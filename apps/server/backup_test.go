package main

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestAccountBackup(t *testing.T) {
	src := t.TempDir()
	dst := filepath.Join(t.TempDir(), "backup #1")
	a, err := openAccounts(src, testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	defer a.db.Close()
	const credentials = `{"email":"owner@example.invalid","password":"test-password-123"}`
	owner := signedIn(t, a, "register", credentials)
	other := signedIn(t, a, "register", `{"email":"other@example.invalid","password":"test-password-123"}`)
	hash := digest("photo")
	webCall(t, a, owner, "PUT", "blobs/"+hash, "photo", 204)
	batch := fmt.Sprintf(`{"v":1,"space":"%s","id":"00000000-0000-4000-8000-000000000001","base":0,"parent":"","changes":[["media","a.png",{"hash":"%s","size":5}],["tags","a",{"name":"a"}]]}`, owner.space, hash)
	webCall(t, a, owner, "POST", "commits", batch, 201)
	if err = backup(src, dst, nil); err != nil {
		t.Fatal(err)
	}
	if err = backup(src, dst, nil); err == nil {
		t.Fatal("overwrote existing backup")
	}
	webCall(t, a, owner, "GET", "head", "", 200)
	recovered, err := openAccounts(dst, testOrigin, "")
	if err != nil {
		t.Fatal(err)
	}
	defer recovered.db.Close()
	webCall(t, recovered, owner, "GET", "head", "", 401)
	device := signedIn(t, recovered, "login", credentials)
	if device.space != owner.space || recovered.spaces[other.space] == nil {
		t.Fatal("missing identity")
	}
	if webCall(t, recovered, device, "GET", "commits/1", "", 200).Body.String() != batch {
		t.Fatal("batch differs")
	}
	if webCall(t, recovered, device, "GET", "blobs/"+hash, "", 200).Body.String() != "photo" {
		t.Fatal("media differs")
	}
	if recovered.disk.used != a.disk.used {
		t.Fatal("lost quota accounting")
	}
	if _, err = a.db.Exec("DELETE FROM current_rows"); err != nil {
		t.Fatal(err)
	}
	if err = backup(src, dst+"-bad", nil); err == nil {
		t.Fatal("accepted inconsistent snapshot")
	}
	if _, err = os.Stat(dst + "-bad"); !os.IsNotExist(err) {
		t.Fatal("partial backup published")
	}
}

func TestPrivateBackup(t *testing.T) {
	src := t.TempDir()
	dst := filepath.Join(t.TempDir(), "backup")
	s, err := openStore(src)
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	if err = backup(src, dst, nil); err != nil {
		t.Fatal(err)
	}
	restored, err := openStore(dst)
	if err != nil {
		t.Fatal(err)
	}
	defer restored.db.Close()
	if restored.head != s.head {
		t.Fatal("new private space after restore")
	}
}
