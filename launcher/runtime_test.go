package main

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"testing/fstest"
)

func TestDownloadRequiresVerifiedBytes(t *testing.T) {
	body := "runtime de prueba"
	sum := fmt.Sprintf("%x", sha256.Sum256([]byte(body)))
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Length", strconv.Itoa(len(body)))
		_, _ = io.WriteString(w, body)
	}))
	defer server.Close()

	target := filepath.Join(t.TempDir(), "runtime", "node.exe")
	percent := 0
	err := downloadRuntime(context.Background(), server.Client(), server.URL, target, sum, func(value int) { percent = value })
	if err != nil || percent != 100 || !verifyFile(target, sum) {
		t.Fatalf("descarga válida no instalada: %v (%d%%)", err, percent)
	}

	wrong := fmt.Sprintf("%x", sha256.Sum256([]byte("otra descarga")))
	if err := downloadRuntime(context.Background(), server.Client(), server.URL, target, wrong, func(int) {}); err == nil {
		t.Fatal("se aceptó un SHA-256 distinto")
	}
	if !verifyFile(target, sum) {
		t.Fatal("la descarga rechazada cambió el archivo válido")
	}
	entries, err := os.ReadDir(filepath.Dir(target))
	if err != nil || len(entries) != 1 {
		t.Fatalf("quedaron archivos temporales: %v %v", entries, err)
	}
}

func TestLocalReadinessRequiresMatchingInstance(t *testing.T) {
	instance := "prueba"
	served := "otra-instalacion"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/health" {
			t.Errorf("ruta inesperada: %s", r.URL.Path)
		}
		_, _ = fmt.Fprintf(w, `{"instance":%q}`, served)
	}))
	defer server.Close()
	_, port, err := net.SplitHostPort(server.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	ready := filepath.Join(t.TempDir(), "inicio.json")
	data := fmt.Sprintf(`{"instance":%q,"port":%s}`, instance, port)
	if err := os.WriteFile(ready, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	if result := readyURL(context.Background(), ready, instance); result != "" {
		t.Fatalf("se confundió el puerto de otra instalación: %s", result)
	}
	served = instance
	if result := readyURL(context.Background(), ready, instance); result != "http://localhost:"+port+"/" {
		t.Fatalf("no se detectó el servidor esperado: %s", result)
	}
}

func TestExtractsPayloadOnce(t *testing.T) {
	target := filepath.Join(t.TempDir(), "app")
	payload := fstest.MapFS{
		"server/desktop.mjs": {Data: []byte("servidor")},
		"public/index.html":  {Data: []byte("interfaz")},
	}
	if err := preparePayload(target, payload); err != nil {
		t.Fatal(err)
	}
	if err := preparePayload(target, fstest.MapFS{}); err != nil {
		t.Fatal(err)
	}
	view, err := os.ReadFile(filepath.Join(target, "public", "index.html"))
	if err != nil || string(view) != "interfaz" {
		t.Fatalf("interfaz no disponible: %v", err)
	}
}
