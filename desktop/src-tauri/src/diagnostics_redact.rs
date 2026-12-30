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
    if s.starts_with("/Users/") {
        return Some(7);
    }
    if s.starts_with("/home/") {
        return Some(6);
    }
    let b = s.as_bytes();
    if b.len() >= 9 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        let rest = &s[2..];
        if rest.len() >= 7
            && (rest[..7].eq_ignore_ascii_case("\\users\\")
                || rest[..7].eq_ignore_ascii_case("/users/"))
        {
            return Some(9);
        }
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
        if bytes.len() - i >= 7
            && input[i..i + 6].eq_ignore_ascii_case("bearer")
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
    let lower = line.to_ascii_lowercase();
    let mut out = String::with_capacity(line.len());
    let mut i = 0;
    while i < bytes.len() {
        if let Some(key_len) = SENSITIVE_KEYS.iter().find_map(|k| {
            let start_ok = i == 0 || !bytes[i - 1].is_ascii_alphanumeric();
            if start_ok && lower[i..].starts_with(k) {
                let after = i + k.len();
                if after == bytes.len() || !bytes[after].is_ascii_alphanumeric() {
                    return Some(k.len());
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
                out.push_str(&line[i..sep]);
                if sep < bytes.len() && matches!(bytes[sep], b'"' | b'\'') {
                    let quote = bytes[sep];
                    let mut end = sep + 1;
                    while end < bytes.len() && bytes[end] != quote {
                        end += 1;
                    }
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
}
