package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"time"

	cos "github.com/tencentyun/cos-go-sdk-v5"
)

type cosMedia struct {
	client *cos.Client
	host   string
}

func (c *cosMedia) name() string {
	if c == nil {
		return ""
	}
	return c.host
}

func configuredCOS() (*cosMedia, error) {
	bucket := os.Getenv("WENGU_COS_BUCKET")
	region := os.Getenv("WENGU_COS_REGION")
	id, key := os.Getenv("WENGU_COS_SECRET_ID"), os.Getenv("WENGU_COS_SECRET_KEY")
	if bucket == "" && region == "" && id == "" && key == "" {
		return nil, nil
	}
	if !regexp.MustCompile("^[a-z0-9][a-z0-9-]{0,48}-[0-9]+$").MatchString(bucket) || !regexp.MustCompile("^[a-z]+-[a-z0-9-]+$").MatchString(region) || id == "" || key == "" {
		return nil, errors.New("invalid or incomplete WENGU_COS configuration")
	}
	u := &url.URL{Scheme: "https", Host: bucket + ".cos." + region + ".myqcloud.com"}
	h := &http.Client{Timeout: 90 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }, Transport: &cos.AuthorizationTransport{SecretID: id, SecretKey: key}}
	client := cos.NewClient(&cos.BaseURL{BucketURL: u}, h)
	return &cosMedia{client, u.Host}, nil
}

func matches(raw []byte, hash string) bool {
	h := sha256.Sum256(raw)
	return hex.EncodeToString(h[:]) == hash
}

func (c *cosMedia) read(ctx context.Context, key, hash string, size int64) ([]byte, error) {
	resp, err := c.client.Object.Get(ctx, key, nil)
	if err != nil {
		return nil, errors.New("COS download failed")
	}
	defer resp.Body.Close()
	if size < 0 || size > limit {
		return nil, errors.New("invalid object size")
	}
	data := make([]byte, size+1)
	n, err := io.ReadFull(resp.Body, data)
	if err != io.ErrUnexpectedEOF && !(size == 0 && err == io.EOF) {
		return nil, errors.New("invalid COS response")
	}
	data = data[:n]
	if int64(len(data)) != size || !matches(data, hash) {
		return nil, errors.New("invalid COS object")
	}
	return data, nil
}
func (c *cosMedia) put(ctx context.Context, key string, raw []byte) error {
	if _, err := c.client.Object.Put(ctx, key, bytes.NewReader(raw), nil); err != nil {
		return errors.New("COS upload failed")
	}
	return nil
}
func objectKey(space, hash string) string { return "wengu/" + space + "/" + hash }

func mediaCost(size int, remote bool) int64 {
	if remote {
		return 256
	}
	return int64((size+4095)/4096*4096 + 4096)
}

// On first COS startup upload each existing file, verify the remote bytes, then
// switch its index entry. An interrupted migration resumes without deleting files.
func (s *store) migrateMedia() error {
	for {
		var hash string
		var size int64
		err := s.db.QueryRow("SELECT hash,size FROM media WHERE space=? AND backend='' LIMIT 1", s.head.Space).Scan(&hash, &size)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		raw, err := os.ReadFile(filepath.Join(s.dir, "blobs", hash))
		if err != nil {
			return err
		}
		if int64(len(raw)) != size || !matches(raw, hash) {
			return errors.New("invalid local attachment")
		}
		ctx := context.Background()
		key := objectKey(s.head.Space, hash)
		if err = s.remote.put(ctx, key, raw); err != nil {
			return err
		}
		if _, err = s.remote.read(ctx, key, hash, size); err != nil {
			return err
		}
		if _, err = s.db.Exec("UPDATE media SET backend=? WHERE space=? AND hash=?", s.remote.name(), s.head.Space, hash); err != nil {
			return err
		}
	}
}
func (s *store) blob(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("hash")
	if !hashPattern.MatchString(hash) {
		w.WriteHeader(400)
		return
	}
	if r.Method != "HEAD" && r.Method != "GET" && r.Method != "PUT" {
		w.WriteHeader(405)
		return
	}
	var raw []byte
	var err error
	if r.Method == "PUT" {
		var ok bool
		raw, ok = s.readUpload(w, r)
		if !ok {
			return
		}
		if !matches(raw, hash) {
			w.WriteHeader(422)
			return
		}
		// Serialize uploads per library without holding a DB transaction or blocking SSE.
		s.upload.Lock()
		defer s.upload.Unlock()
	}
	var size int64
	var backend string
	err = s.db.QueryRow("SELECT size,backend FROM media WHERE space=? AND hash=?", s.head.Space, hash).Scan(&size, &backend)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		w.WriteHeader(500)
		return
	}
	path := filepath.Join(s.dir, "blobs", hash)
	if r.Method == "PUT" {
		if err == nil {
			w.WriteHeader(204)
			return
		}
		cost := mediaCost(len(raw), s.remote != nil)
		if q := s.quota; q != nil {
			// The upload lock serializes the check and registration for this space.
			var pending int64
			if err := s.db.QueryRow(`SELECT coalesce(sum(size),0) FROM pending_media
                JOIN media USING(space,hash) WHERE space=?`, s.head.Space).Scan(&pending); err != nil {
				w.WriteHeader(500)
				return
			}
			if pending+int64(len(raw)) > 2*userLimit {
				http.Error(w, "media_limit", 507)
				return
			}
			// Even empty objects consume bucket operations and index space.
			if q.objects >= 100_000 {
				w.WriteHeader(507)
				return
			}
		}
		if !s.quota.reserve(0, cost) {
			w.WriteHeader(507)
			return
		}
		if s.remote == nil {
			err = save(path, raw)
		} else {
			err = s.remote.put(r.Context(), objectKey(s.head.Space, hash), raw)
		}
		if err == nil {
			err = s.recordMedia(hash, len(raw), cost)
		}
		if err != nil {
			s.quota.release(0, cost)
			w.WriteHeader(502)
			return
		}
		if s.quota != nil {
			s.quota.objects++
		}
		w.WriteHeader(204)
		return
	}
	if err != nil {
		w.WriteHeader(404)
		return
	}
	if r.Method == "GET" && !s.charge(w, 0, size) {
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	if backend == "" {
		http.ServeFile(w, r, path)
		return
	}
	if r.Method == "HEAD" {
		w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
		w.WriteHeader(200)
		return
	}
	if !s.acquire(r.Context()) {
		return
	}
	defer s.releaseDownload()
	raw, err = s.remote.read(r.Context(), objectKey(s.head.Space, hash), hash, size)
	if err != nil {
		w.WriteHeader(502)
		return
	}
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(raw))
}

const batchBytes = 4 << 20

// JSON hash array -> hash/base64 map. Skip absent and oversized objects.
// Account for base64 expansion, quotes, punctuation and braces before reading.
func (s *store) blobBatch(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	raw, ok := s.readUpload(w, r)
	if !ok {
		return
	}
	var hashes []string
	if json.Unmarshal(raw, &hashes) != nil || len(hashes) == 0 || len(hashes) > 512 {
		w.WriteHeader(400)
		return
	}
	for _, hash := range hashes {
		if !hashPattern.MatchString(hash) {
			w.WriteHeader(400)
			return
		}
	}
	if !s.acquire(r.Context()) {
		return
	}
	defer s.releaseDownload()
	type object struct {
		size    int64
		backend string
	}
	planned := make(map[string]object)
	remaining := batchBytes - 2
	for _, hash := range hashes {
		if _, ok := planned[hash]; ok {
			continue
		}
		var size int64
		var backend string
		err := s.db.QueryRow("SELECT size,backend FROM media WHERE space=? AND hash=?", s.head.Space, hash).Scan(&size, &backend)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil || size < 0 {
			w.WriteHeader(500)
			return
		}
		if size > batchBytes {
			continue
		}
		cost := len(hash) + 6 + base64.StdEncoding.EncodedLen(int(size))
		if len(planned) == 0 {
			cost--
		} // no leading comma
		if cost > remaining {
			continue
		}
		planned[hash] = object{size, backend}
		remaining -= cost
	}
	if !s.charge(w, 0, int64(batchBytes-remaining)) {
		return
	}
	out := make(map[string][]byte, len(planned))
	for hash, obj := range planned {
		size, backend := obj.size, obj.backend
		var err error
		var data []byte
		if backend == "" {
			data, err = os.ReadFile(filepath.Join(s.dir, "blobs", hash))
			if err == nil && (int64(len(data)) != size || !matches(data, hash)) {
				err = errInvalid
			}
		} else {
			data, err = s.remote.read(r.Context(), objectKey(s.head.Space, hash), hash, size)
		}
		if err != nil {
			w.WriteHeader(502)
			return
		}
		out[hash] = data
	}
	encoded, err := json.Marshal(out)
	if err != nil {
		w.WriteHeader(500)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Write(encoded)
}
