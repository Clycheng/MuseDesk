use crate::engines::*;
use serde_json::Value;
use std::fs;
use tempfile::tempdir;

fn sample_deepseek_input(key: &str) -> UpsertApiEngineInput {
    UpsertApiEngineInput {
        id: "deepseek".to_string(),
        display_name: "DeepSeek".to_string(),
        kind: "api_openai".to_string(),
        provider: "deepseek".to_string(),
        base_url: "https://api.deepseek.com/v1/".to_string(),
        model: "deepseek-chat".to_string(),
        api_key: key.to_string(),
        clear_api_key: false,
        context_window: 128_000,
        accent_color: "#2563eb".to_string(),
        enabled: Some(true),
        enable_tools: Some(true),
    }
}

#[test]
fn validates_custom_ids_urls_and_masks_keys() {
    assert_eq!(validate_custom_engine_id(" DeepSeek_1 ").unwrap(), "deepseek_1");
    for bad in ["a", "-abc", "claude", "Codex", "antigravity", "bad slug", "a".repeat(41).as_str()] {
        assert!(validate_custom_engine_id(bad).is_err(), "should reject {bad}");
    }

    assert_eq!(
        validate_api_base_url("https://api.deepseek.com/v1/").unwrap(),
        "https://api.deepseek.com/v1"
    );
    assert_eq!(
        validate_api_base_url("http://127.0.0.1:11434/v1/").unwrap(),
        "http://127.0.0.1:11434/v1"
    );
    for bad_url in [
        "",
        "http://api.deepseek.com/v1",
        "javascript:alert(1)",
        "file:///etc/passwd",
        "https://user:pass@api.deepseek.com/v1",
        "https://api.deepseek.com/v1?key=1",
    ] {
        assert!(validate_api_base_url(bad_url).is_err(), "should reject {bad_url}");
    }

    assert_eq!(mask_api_key(""), "");
    assert_eq!(mask_api_key("short"), "****");
    assert_eq!(mask_api_key("sk-1234567890abcd"), "sk-****abcd");
    assert_eq!(mask_api_key("sk-ant-api03-12345678wxyz"), "sk-ant-****wxyz");
    assert_eq!(mask_api_key("$DEEPSEEK_API_KEY"), "$DEEPSEEK_API_KEY");
}

#[test]
fn preserves_unknown_fields_and_non_api_engines_with_0600_permissions() {
    let dir = tempdir().unwrap();
    let initial = r#"{
  "version": 1,
  "customTopMeta": "keep-me",
  "engines": [
    {
      "id": "my-cli",
      "displayName": "My Plugin CLI",
      "kind": "plugin_cli",
      "provider": "custom_cli",
      "command": "/usr/local/bin/my-cli",
      "enabled": true,
      "futureField": 42
    },
    {
      "id": "deepseek",
      "displayName": "DeepSeek Old",
      "kind": "api_openai",
      "provider": "deepseek",
      "baseUrl": "https://api.deepseek.com/v1",
      "model": "deepseek-chat",
      "apiKey": "sk-original-secret-9999",
      "enabled": true,
      "extraEngineField": "must-survive"
    }
  ]
}"#;
    fs::write(dir.path().join("engines.json"), initial).unwrap();

    // Update deepseek with blank apiKey -> preserves stored secret + unknown field!
    let mut update = sample_deepseek_input("");
    update.model = "deepseek-reasoner".to_string();
    let summary = upsert_api_engine(dir.path(), &update).unwrap();

    assert_eq!(summary.engines.len(), 1);
    assert_eq!(summary.ready_count, 1);
    assert_eq!(summary.other_engine_count, 1);
    let ds = &summary.engines[0];
    assert_eq!(ds.model, "deepseek-reasoner");
    assert!(ds.has_api_key);
    assert_eq!(ds.api_key_preview, "sk-****9999");

    // Verify public DTO serialization never exposes plaintext secret.
    let ipc_json = serde_json::to_string(&summary).unwrap();
    assert!(!ipc_json.contains("sk-original-secret-9999"));

    // Verify disk file preserves top-level unknown field, plugin_cli, and extraEngineField.
    let raw_disk = fs::read_to_string(dir.path().join("engines.json")).unwrap();
    let disk: Value = serde_json::from_str(&raw_disk).unwrap();
    assert_eq!(disk["customTopMeta"], "keep-me");
    let arr = disk["engines"].as_array().unwrap();
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["id"], "my-cli");
    assert_eq!(arr[0]["futureField"], 42);
    assert_eq!(arr[1]["extraEngineField"], "must-survive");
    assert_eq!(arr[1]["apiKey"], "sk-original-secret-9999");

    // Refuses overwriting or deleting non-API engine ID.
    let mut conflict = sample_deepseek_input("sk-new-secret-123456");
    conflict.id = "my-cli".to_string();
    assert!(upsert_api_engine(dir.path(), &conflict).is_err());
    assert!(delete_api_engine(dir.path(), "my-cli").is_err());

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(dir.path().join("engines.json"))
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600);
    }
}

#[test]
fn allows_empty_key_for_ollama_and_supports_delete() {
    let dir = tempdir().unwrap();
    let ollama = UpsertApiEngineInput {
        id: "ollama".to_string(),
        display_name: "Ollama 本地".to_string(),
        kind: "api_openai".to_string(),
        provider: "ollama".to_string(),
        base_url: "http://127.0.0.1:11434/v1".to_string(),
        model: "qwen2.5:14b".to_string(),
        api_key: String::new(),
        clear_api_key: false,
        context_window: 0,
        accent_color: String::new(),
        enabled: Some(true),
        enable_tools: Some(true),
    };
    let summary = upsert_api_engine(dir.path(), &ollama).unwrap();
    assert_eq!(summary.ready_count, 1);
    assert_eq!(summary.engines[0].context_window, 32_768);
    assert!(summary.engines[0].ready_for_tenants);

    // Cloud provider without key must be rejected.
    assert!(upsert_api_engine(dir.path(), &sample_deepseek_input("")).is_err());

    let after_delete = delete_api_engine(dir.path(), "ollama").unwrap();
    assert!(after_delete.engines.is_empty());
    assert_eq!(after_delete.ready_count, 0);
}
