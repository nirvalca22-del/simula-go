package main

import (
	"compress/gzip"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

func preparePayload(target string, payload fs.FS) error {
	entry := filepath.Join("server", "desktop.mjs")
	if _, err := os.Stat(filepath.Join(target, entry)); err == nil {
		return nil
	}
	stage, err := os.MkdirTemp(filepath.Dir(target), ".app-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	err = fs.WalkDir(payload, ".", func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		to := filepath.Join(stage, filepath.FromSlash(path))
		if entry.IsDir() {
			return os.MkdirAll(to, 0700)
		}
		if path == "server/media-tools/whisper-cli-avx2.exe.gz" {
			source, err := payload.Open(path)
			if err != nil {
				return err
			}
			defer source.Close()
			reader, err := gzip.NewReader(source)
			if err != nil {
				return err
			}
			defer reader.Close()
			file, err := os.OpenFile(strings.TrimSuffix(to, ".gz"), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			if err != nil {
				return err
			}
			_, copyErr := io.Copy(file, reader)
			err = file.Close()
			if copyErr != nil {
				return copyErr
			}
			return err
		}
		data, err := fs.ReadFile(payload, path)
		if err != nil {
			return err
		}
		return os.WriteFile(to, data, 0600)
	})
	if err != nil {
		return err
	}
	if err = os.Rename(stage, target); err != nil {
		if _, current := os.Stat(filepath.Join(target, entry)); current == nil {
			return nil
		}
	}
	return err
}
