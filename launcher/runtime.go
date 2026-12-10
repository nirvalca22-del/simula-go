package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

const nodeVersion = "22.23.5"
const nodeURL = "https://nodejs.org/dist/v" + nodeVersion + "/win-x64/node.exe"
const nodeSHA256 = "247e9693d316da9857e44990e5e11709f596f18112251b8026ec6eed80bdf38a"
const maxRuntimeSize = 120 * 1024 * 1024

func verifyFile(path, want string) bool {
	file, err := os.Open(path)
	if err != nil {
		return false
	}
	defer file.Close()
	sum := sha256.New()
	n, err := io.Copy(sum, io.LimitReader(file, maxRuntimeSize+1))
	check, decodeErr := hex.DecodeString(want)
	return err == nil && n <= maxRuntimeSize && decodeErr == nil && subtle.ConstantTimeCompare(sum.Sum(nil), check) == 1
}

type progressWriter struct {
	total, current int64
	last           int
	update         func(int)
}

func (p *progressWriter) Write(data []byte) (int, error) {
	p.current += int64(len(data))
	if p.total > 0 {
		percent := int(p.current * 100 / p.total)
		if percent <= 100 && percent != p.last {
			p.last = percent
			p.update(percent)
		}
	}
	return len(data), nil
}

func installRuntime(source io.Reader, target, expected string) error {
	if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(target), "node-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	n, copyErr := io.Copy(file, io.LimitReader(source, maxRuntimeSize+1))
	closeErr := file.Close()
	if err := errors.Join(copyErr, closeErr); err != nil {
		return err
	}
	if n > maxRuntimeSize || !verifyFile(file.Name(), expected) {
		return errors.New("el motor incluido no coincide con la suma SHA-256 oficial")
	}
	return os.Rename(file.Name(), target)
}

func downloadRuntime(ctx context.Context, client *http.Client, url, target, expected string, update func(int)) error {
	if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("Node.js respondió con estado %d", resp.StatusCode)
	}
	if resp.ContentLength > maxRuntimeSize {
		return errors.New("la descarga supera el tamaño permitido")
	}

	file, err := os.CreateTemp(filepath.Dir(target), "node-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	counter := &progressWriter{total: resp.ContentLength, update: update, last: -1}
	n, copyErr := io.Copy(io.MultiWriter(file, counter), io.LimitReader(resp.Body, maxRuntimeSize+1))
	closeErr := file.Close()
	if copyErr != nil || closeErr != nil || n > maxRuntimeSize {
		return errors.New("la descarga quedó incompleta")
	}
	if !verifyFile(file.Name(), expected) {
		return errors.New("el archivo descargado no coincide con la suma SHA-256 oficial")
	}
	return os.Rename(file.Name(), target)
}

type readyState struct {
	Port     int    `json:"port"`
	Instance string `json:"instance"`
	Version  string `json:"version"`
}

func readReady(readyFile, instance string) readyState {
	data, err := os.ReadFile(readyFile)
	if err != nil {
		return readyState{}
	}
	var ready readyState
	if json.Unmarshal(data, &ready) != nil || ready.Port <= 0 || ready.Port > 65535 || ready.Instance != instance {
		return readyState{}
	}
	return ready
}

func readyURL(ctx context.Context, readyFile, instance string) string {
	ready := readReady(readyFile, instance)
	if ready.Port == 0 {
		return ""
	}
	port := strconv.Itoa(ready.Port)
	// Try both loopback addresses without sending local probes through a system proxy.
	client := &http.Client{
		Timeout: 500 * time.Millisecond, Transport: &http.Transport{DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	for _, host := range []string{"127.0.0.1", "[::1]"} {
		req, err := http.NewRequestWithContext(ctx, "GET", "http://"+host+":"+port+"/api/health", nil)
		if err != nil {
			return ""
		}
		res, err := client.Do(req)
		if err != nil {
			continue
		}
		var running readyState
		decodeErr := json.NewDecoder(io.LimitReader(res.Body, 4096)).Decode(&running)
		res.Body.Close()
		if res.StatusCode == 200 && decodeErr == nil && running.Instance == instance {
			return "http://localhost:" + port + "/"
		}
	}
	return ""
}
