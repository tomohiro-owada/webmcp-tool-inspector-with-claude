package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os/exec"
	"strings"
)

type Request struct {
	Prompt string `json:"prompt"`
	Model  string `json:"model,omitempty"`
}

type Response struct {
	Result string `json:"result"`
	Error  string `json:"error,omitempty"`
}

var defaultModel string

func handlePrompt(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	w.Header().Set("Content-Type", "application/json")

	if r.Method == "OPTIONS" {
		w.WriteHeader(http.StatusOK)
		return
	}

	if r.Method != "POST" {
		w.WriteHeader(http.StatusMethodNotAllowed)
		json.NewEncoder(w).Encode(Response{Error: "POST only"})
		return
	}

	var req Request
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(Response{Error: "invalid JSON"})
		return
	}

	if req.Prompt == "" {
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(Response{Error: "prompt is required"})
		return
	}

	model := req.Model
	if model == "" {
		model = defaultModel
	}

	log.Printf("[%s] Prompt: %s", model, truncate(req.Prompt, 200))

	args := []string{"-p"}
	if model != "" {
		args = append(args, "--model", model)
	}
	args = append(args, req.Prompt)

	cmd := exec.Command("claude", args...)
	output, err := cmd.CombinedOutput()
	if err != nil {
		log.Printf("Error: %v, Output: %s", err, string(output))
		w.WriteHeader(http.StatusInternalServerError)
		json.NewEncoder(w).Encode(Response{
			Error:  err.Error(),
			Result: string(output),
		})
		return
	}

	result := strings.TrimSpace(string(output))
	log.Printf("Result: %s", truncate(result, 200))

	json.NewEncoder(w).Encode(Response{Result: result})
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{
		"status": "ok",
		"model":  defaultModel,
	})
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "..."
}

func main() {
	port := flag.String("port", "9111", "server port")
	flag.StringVar(&defaultModel, "model", "haiku", "default Claude model (haiku, sonnet, opus)")
	flag.Parse()

	http.HandleFunc("/prompt", handlePrompt)
	http.HandleFunc("/health", handleHealth)

	fmt.Printf("🚀 WebMCP Claude Bridge\n")
	fmt.Printf("   Model:  %s\n", defaultModel)
	fmt.Printf("   POST    http://localhost:%s/prompt\n", *port)
	fmt.Printf("   GET     http://localhost:%s/health\n", *port)
	fmt.Printf("\n")

	log.Fatal(http.ListenAndServe(":"+*port, nil))
}
