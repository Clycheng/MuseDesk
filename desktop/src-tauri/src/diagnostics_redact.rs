const SENSITIVE_KEYS: [&str; 12] = [
    "x-api-key",
    "api_key",
    "apikey",
    "devicetoken",
    "device_token",
    "privatekeyhex",
    "private_key_hex",
    "access_token",
    "accesstoken",
    "refresh_token",
    "authorization",
    "password",
];

/// Secondary deterministic redaction pass covering API keys, Bearer tokens,
/// structured key-value secrets (`x-api-key`, `deviceToken`, `privateKeyHex`, etc.),
/// and local user home paths across macOS/Linux/Windows.
pub fn redact_sensitive_text(input: &str) -> String {
    let mut text = input.to_string();
    if let Some(home) = dirs::home_dir() {
        let home_str = home.display().to_string();
        if home_str.len() > 1 {
            text = text.replace(&home_str, "<HOME>");
        }
    }
    text = redact_user_home_paths(&text);
    text = redact_sk_tokens(&text);
    text = redact_bearer_tokens(&text);
    redact_sensitive_kv_lines(&text)
}

fn is_token_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b'+' | b'/' | b'=')
}

fn is_path_segment_byte(b: u8) -> bool {
    !matches!(
        b,
        b'/' | b'\\' | b' ' | b'\t' | b'\r' | b'\n' | b'"' | b'\'' | b',' | b';' | b')' | b']' | b'}'
    )
}

fn redact_user_home_paths(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if let Some(prefix_len) = match_home_prefix(&input[i..]) {
            let user_start = i + prefix_len;
            let mut user_end = user_start;
            while user_end < bytes.len() && is_path_segment_byte(bytes[user_end]) {
                user_end += 1;
            }
            if user_end > user_start {
                out.push_str("<HOME>");
                i = user_end;
                continue;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn match_home_prefix(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    if b.starts_with(b"/Users/") {
        return Some(7);
    }
    if b.starts_with(b"/home/") {
        return Some(6);
    }
    if b.len() >= 9
        && b[0].is_ascii_alphabetic()
        && b[1] == b':'
        && (b[2..9].eq_ignore_ascii_case(b"\\users\\")
            || b[2..9].eq_ignore_ascii_case(b"/users/"))
    {
        return Some(9);
    }
    None
}

fn redact_sk_tokens(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        let boundary_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if boundary_ok && input[i..].starts_with("sk-") {
            let mut end = i + 3;
            while end < bytes.len()
                && (bytes[end].is_ascii_alphanumeric() || matches!(bytes[end], b'_' | b'-' | b'*'))
            {
                end += 1;
            }
            if end - (i + 3) >= 4 {
                out.push_str("[REDACTED_API_KEY]");
                i = end;
                continue;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn redact_bearer_tokens(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        let boundary_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
        if boundary_ok
            && bytes.len() - i >= 7
            && bytes[i..i + 6].eq_ignore_ascii_case(b"bearer")
            && bytes[i + 6].is_ascii_whitespace()
        {
            let mut val_start = i + 6;
            while val_start < bytes.len() && bytes[val_start].is_ascii_whitespace() {
                val_start += 1;
            }
            let mut val_end = val_start;
            while val_end < bytes.len() && is_token_byte(bytes[val_end]) {
                val_end += 1;
            }
            if val_end > val_start {
                out.push_str("Bearer [REDACTED]");
                i = val_end;
                continue;
            }
        }
        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn redact_sensitive_kv_lines(input: &str) -> String {
    let mut result = String::with_capacity(input.len());
    for (idx, line) in input.split('\n').enumerate() {
        if idx > 0 {
            result.push('\n');
        }
        result.push_str(&redact_sensitive_kv_in_line(line));
    }
    result
}

fn redact_sensitive_kv_in_line(line: &str) -> String {
    let bytes = line.as_bytes();
    let mut out = String::with_capacity(line.len());
    let mut i = 0;
    while i < bytes.len() {
        if let Some(key_len) = SENSITIVE_KEYS.iter().find_map(|k| {
            let start_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
            let k_bytes = k.as_bytes();
            if start_ok
                && bytes.len() - i >= k_bytes.len()
                && bytes[i..i + k_bytes.len()].eq_ignore_ascii_case(k_bytes)
            {
                let after = i + k_bytes.len();
                if after == bytes.len() || !bytes[after].is_ascii_alphanumeric() {
                    return Some(k_bytes.len());
                }
            }
            None
        }) {
            let mut sep = i + key_len;
            if sep < bytes.len() && matches!(bytes[sep], b'"' | b'\'') {
                sep += 1;
            }
            while sep < bytes.len() && bytes[sep].is_ascii_whitespace() {
                sep += 1;
            }
            if sep < bytes.len() && matches!(bytes[sep], b':' | b'=') {
                sep += 1;
                while sep < bytes.len() && bytes[sep].is_ascii_whitespace() {
                    sep += 1;
                }
                if sep < bytes.len() && matches!(bytes[sep], b'"' | b'\'') {
                    let quote = bytes[sep];
                    let mut end = sep + 1;
                    while end < bytes.len() && bytes[end] != quote {
                        end += 1;
                    }
                    out.push_str(&line[i..sep]);
                    out.push(quote as char);
                    out.push_str("[REDACTED]");
                    if end < bytes.len() {
                        out.push(quote as char);
                        i = end + 1;
                    } else {
                        i = end;
                    }
                    continue;
                }
                let mut end = sep;
                while end < bytes.len() && is_token_byte(bytes[end]) {
                    end += 1;
                }
                if end > sep {
                    out.push_str(&line[i..sep]);
                    out.push_str("[REDACTED]");
                    i = end;
                    continue;
                }
            }
        }
        let ch = line[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_all_sensitive_secrets_and_home_paths() {
        let raw = concat!(
            "openai key sk-proj-abc1234567890 and anthropic sk-ant-api03-xyz987654321\n",
            "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig\n",
            "upstream err Bearer tok_standalone_987654\n",
            "x-api-key: super-secret-header-value\n",
            "{\"deviceToken\": \"dev_tok_99999\", \"privateKeyHex\": \"deadbeefcafebabe0123456789\"}\n",
            "paths: /Users/alice/code/secret /home/bob/data C:\\Users\\carol\\AppData\\MuseDesk\n"
        );
        let redacted = redact_sensitive_text(raw);

        for forbidden in [
            "sk-proj-",
            "sk-ant-",
            "eyJhbGciOi",
            "tok_standalone_987654",
            "super-secret-header-value",
            "dev_tok_99999",
            "deadbeefcafebabe0123456789",
            "/Users/alice",
            "/home/bob",
            "C:\\Users\\carol",
        ] {
            assert!(
                !redacted.contains(forbidden),
                "leaked forbidden secret `{forbidden}` in:\n{redacted}"
            );
        }
        assert!(redacted.contains("[REDACTED_API_KEY]"));
        assert!(redacted.contains("Bearer [REDACTED]"));
        assert!(redacted.contains("<HOME>"));
    }

    #[test]
    fn handles_utf8_chinese_logs_emoji_and_mixed_boundaries_without_panicking() {
        let raw = concat!(
            "#1 [1700000000000] [system] 本地节点已启动 🚀 (hostName: My电脑主机)\n",
            "lastError: 本地节点启动失败，原因 a:本地权限异常\n",
            "中文紧邻Bearer tok_zh_secret_888 与 sk-zh-secret999999 以及 /Users/小明/桌面\n",
            "password: 未设置中文提示，deviceToken: \"zh_dev_tok_777\"\n",
            "Windows路径 D:\\Users\\张三\\MuseDesk 与 C:/Users/李四/data\n"
        );
        let redacted = redact_sensitive_text(raw);

        assert!(redacted.contains("本地节点已启动 🚀"));
        assert!(redacted.contains("hostName: My电脑主机"));
        assert!(redacted.contains("a:本地权限异常"));
        assert!(redacted.contains("password: 未设置中文提示"));
        assert!(!redacted.contains("password: password:"));
        for secret in [
            "tok_zh_secret_888",
            "sk-zh-secret999999",
            "zh_dev_tok_777",
            "/Users/小明",
            "D:\\Users\\张三",
            "C:/Users/李四",
        ] {
            assert!(
                !redacted.contains(secret),
                "leaked `{secret}` in UTF-8 redacted output:\n{redacted}"
            );
        }
    }
}
