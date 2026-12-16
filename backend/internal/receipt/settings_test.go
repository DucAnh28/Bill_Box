package receipt

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/DucAnh28/Bill_Box/backend/internal/storage"
	"github.com/google/uuid"
)

func TestAISettingsPersistenceAndMultiImageRequest(t *testing.T) {
	dir := t.TempDir()
	key := "fake-receipt-key"
	var calls int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		var req struct {
			Model    string
			Messages []struct{ Content json.RawMessage }
		}
		if json.NewDecoder(r.Body).Decode(&req) != nil || len(req.Messages) != 2 {
			t.Error("unexpected request")
			return
		}
		var parts []struct {
			Type  string               `json:"type"`
			Image struct{ URL string } `json:"image_url"`
		}
		if json.Unmarshal(req.Messages[1].Content, &parts) != nil || len(parts) != 3 || parts[1].Image.URL != "data:image/png;base64,AQ==" || parts[2].Image.URL != "data:image/jpeg;base64,Ag==" {
			t.Error("expected both images in upload order")
		}
		if req.Model != "second" || r.Header.Get("Authorization") != "Bearer "+key {
			t.Error("wrong model or key")
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"type\":\"expense\",\"amount_vnd\":10000,\"confidence\":0.9}"}}]}`))
	}))
	defer srv.Close()
	ai, err := OpenAISettings(dir, "test", "secret")
	if err != nil {
		t.Fatal(err)
	}
	input := AISettingsInput{BaseURL: srv.URL + "/v1/", Model: "first", APIKey: &key}
	if err := ai.Save(input); err != nil {
		t.Fatal(err)
	}
	encrypted, err := os.ReadFile(ai.path)
	if err != nil || bytes.Contains(encrypted, []byte(key)) {
		t.Fatal("expected encrypted settings")
	}
	rotated, err := OpenAISettings(dir, "test", "replacement")
	if err == nil || rotated == nil || rotated.Ready() {
		t.Fatal("rotating server secret must require new AI settings")
	}
	ai, err = OpenAISettings(dir, "test", "secret")
	if err != nil || !ai.Settings().HasAPIKey || ai.Settings().Model != "first" {
		t.Fatal("expected persisted settings", err)
	}
	input.Model = "second"
	input.APIKey = nil
	if err := ai.Save(input); err != nil {
		t.Fatal(err)
	}
	if ai.Save(AISettingsInput{BaseURL: "https://different.example/v1", Model: "other"}) == nil {
		t.Fatal("changing gateway must not reuse stored credentials")
	}
	res, _, err := ai.Extract(context.Background(), []Image{{[]byte{1}, "image/png"}, {[]byte{2}, "image/jpeg"}}, nil)
	if err != nil || res.AmountVND != 10000 || calls != 1 {
		t.Fatal("single extraction", err, calls)
	}
	empty := ""
	input.APIKey = &empty
	if err := ai.Save(input); err != nil || ai.Settings().HasAPIKey {
		t.Fatal("explicit key removal", err)
	}
}

func TestRejectInvalidGatewayEvenWithNewKey(t *testing.T) {
	ai, err := OpenAISettings(t.TempDir(), "test", "secret")
	if err != nil {
		t.Fatal(err)
	}
	key := "fake-key"
	for _, addr := range []string{"file:///images", "http://169.254.169.254", "https://name:key@ai.example/v1", "https://ai.example/v1?key=fake", "https://ai.example/#fake", "http://public.example/v1", "https://"} {
		if err := ai.Save(AISettingsInput{BaseURL: addr, Model: "model", APIKey: &key}); err == nil {
			t.Errorf("accepted %q", addr)
		}
	}
	if ai.Ready() {
		t.Fatal("invalid gateway activated")
	}
}

func TestQueuedScanCannotFollowChangedDestination(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	ai, err := OpenAISettings(dir, "test", "secret")
	if err != nil {
		t.Fatal(err)
	}
	repo := newMemoryReceiptRepo()
	local := storage.NewLocalFileStore(dir)
	svc := NewService(repo, local, nil)
	worker := NewWorker(repo, local, nil, ai)
	owner := uuid.New()
	var called bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer server.Close()
	if err := ai.Save(AISettingsInput{BaseURL: server.URL, Model: "old-model"}); err != nil {
		t.Fatal(err)
	}
	up, err := svc.UploadReceipt(ctx, owner, [][]byte{testWebPBytes()}, 1, ai.Destination().ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := ai.Save(AISettingsInput{BaseURL: server.URL, Model: "new-model"}); err != nil {
		t.Fatal(err)
	}
	if ok, err := worker.ProcessNext(ctx); err != nil || !ok || called {
		t.Fatal("unapproved model received a scan", err)
	}
	job, err := svc.GetJob(ctx, owner, up.Job.ID)
	if err != nil || string(job.Status) != "failed" || job.Attempts != 0 {
		t.Fatal("expected a recoverable job", err)
	}
	if _, err := svc.RetryJob(ctx, owner, job.ID, ai.Destination().ID); err != nil {
		t.Fatal(err)
	}
	if ok, err := worker.ProcessNext(ctx); err != nil || !ok || !called {
		t.Fatal("approved retry not sent", err)
	}
}
