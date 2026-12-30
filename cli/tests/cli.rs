use std::fs;
use std::io::{BufRead, BufReader, Cursor, Read, Write};
use std::net::TcpListener;
use std::process::{Command, Output};
use std::thread;

use png::{ColorType, Decoder, Encoder};
use serde_json::json;
use sha2::{Digest, Sha256};
use tempfile::tempdir;

const ASSET: &str = "1176a0ab-5930-4677-bca3-19df668eda3b";
const ID: &str = "56954ba3-86bf-4a6b-bff7-3e35439e2768";
const LATEST: &str = "18ecba88-d089-47c5-89ee-4517d04ae8e9";
const REQUEST: &str = "4dbf298d-e737-483f-b5f3-759a3d5f9293";

fn sprite() -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_sprite"));
    command.env("SPRITEDESK_URL", "invalid");
    command
}

fn png(pixels: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::new();
    let mut encoder = Encoder::new(&mut bytes, (pixels.len() / 4) as u32, 1);
    encoder.set_color(ColorType::Rgba);
    encoder
        .write_header()
        .unwrap()
        .write_image_data(pixels)
        .unwrap();
    bytes
}

fn get(command: &mut Command, responses: Vec<Vec<u8>>) -> Output {
    exchange(command, responses, ID).0
}

fn exchange(
    command: &mut Command,
    responses: Vec<Vec<u8>>,
    download_id: &'static str,
) -> (Output, Vec<u8>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let (tx, rx) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let mut posted = Vec::new();
        for (index, body) in responses.iter().enumerate() {
            let (mut conn, _) = listener.accept().unwrap();
            let mut request = BufReader::new(&conn);
            let expected = match index {
                0 => "GET /api/sprites".to_string(),
                1 => format!("GET /api/sprites/{download_id}/png"),
                _ => "POST /api/sprites".to_string(),
            };
            let mut headers = request.by_ref().lines().map(|s| s.unwrap());
            assert_eq!(headers.next().unwrap(), format!("{expected} HTTP/1.1"));
            let mut length = 0;
            for line in headers.take_while(|h| !h.is_empty()) {
                if let Some(value) = line.to_lowercase().strip_prefix("content-length: ") {
                    length = value.parse().unwrap();
                }
            }
            posted.resize(length, 0);
            request.read_exact(&mut posted).unwrap();
            let status = if body.is_empty() {
                "307 Temporary Redirect\r\nLocation: /bounce"
            } else {
                "200 OK"
            };
            write!(
                conn,
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            )
            .unwrap();
            conn.write_all(body).unwrap();
        }
        tx.send(posted).unwrap();
    });
    let output = command.env("SPRITEDESK_URL", url).output().unwrap();
    let body = rx.recv_timeout(std::time::Duration::from_secs(3)).unwrap();
    (output, body)
}

fn catalog(bytes: &[u8]) -> Vec<u8> {
    let hash = format!("{:x}", Sha256::digest(bytes));
    let version = |n, status, name| {
        json!({
            "id": if n == 1 { ID } else if n == 2 { LATEST } else { "8e9d6226-e989-48f8-bfa7-2448f9eecb5b" },
            "assetId": ASSET, "name": name, "version": n, "status": status, "tags": ["Torch"],
            "width": 1, "height": 1, "sha256": hash,
            "author": "작가", "source": "직접 제작", "license": "내부용",
            "frameWidth": 1, "frameHeight": 1, "fps": 12,
        })
    };
    json!({"versions":[
        version(3,"pending","미검수"),
        version(2,"approved","최신본"),
        version(1,"approved","원본")
    ]})
    .to_string()
    .into_bytes()
}

#[test]
fn find_limits_results_to_latest_approved_and_direct_files() {
    let dir = tempdir().unwrap();
    let path = dir.path();
    fs::write(path.join("torch.png"), png(&[0; 4])).unwrap();
    fs::create_dir(path.join("torch-dir.png")).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(path.join("torch.png"), path.join("torch-link.png")).unwrap();
    let result = get(
        sprite().args(["find", "tOrCh", "--folder"]).arg(path),
        vec![catalog(&[])],
    );
    assert!(result.status.success());
    let output = String::from_utf8(result.stdout).unwrap();
    assert!(output.contains("최신본") && output.contains("torch.png"));
    assert_eq!(output.lines().count(), 2);
}

#[test]
fn pull_pins_version_and_rejects_pending_broken_or_existing_files() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("torch.png");
    let good = png(&[11, 22, 33, 255]);
    let records = catalog(&good);
    let fetch = |v: &str, responses| {
        get(
            sprite()
                .args(["pull", ASSET, "--version", v, "--out"])
                .arg(&path),
            responses,
        )
    };
    assert!(!fetch("3", vec![records.clone()]).status.success());
    assert!(!fetch("1", vec![records.clone(), vec![42]]).status.success());
    assert!(!path.exists());
    assert!(
        fetch("1", vec![records.clone(), good.clone()])
            .status
            .success()
    );
    assert_eq!(fs::read(&path).unwrap(), good);
    fs::write(&path, b"keep").unwrap();
    assert!(!fetch("1", vec![records, good]).status.success());
    assert_eq!(fs::read(path).unwrap(), b"keep");
}

#[test]
fn rejects_external_server_redirect_and_conflicting_upload_modes() {
    for url in [
        "http://example.com",
        "http://localhost@example.com",
        "http://127.0.0.1/else",
    ] {
        let output = sprite()
            .env("SPRITEDESK_URL", url)
            .arg("find")
            .output()
            .unwrap();
        assert!(String::from_utf8_lossy(&output.stderr).contains("로컬 HTTP"));
    }
    let redirect = get(sprite().arg("find"), vec![vec![]]);
    assert!(String::from_utf8_lossy(&redirect.stderr).contains("307"));
    let both = sprite()
        .args([
            "push",
            "x.png",
            "--name",
            "x",
            "--source",
            "x",
            "--license",
            "x",
            "--author",
            "x",
            "--base-id",
            ID,
            "--derived-from",
            ID,
        ])
        .output()
        .unwrap();
    assert_eq!(both.status.code(), Some(2));
}

#[test]
fn recolor_preserves_alpha_transparent_pixels_and_mask_exterior() {
    let dir = tempdir().unwrap();
    let input = [250, 1, 2, 128, 250, 1, 2, 255, 250, 1, 2, 0, 0, 1, 2, 255];
    let mask = [0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 255];
    fs::write(dir.path().join("in.png"), png(&input)).unwrap();
    fs::write(dir.path().join("mask.png"), png(&mask)).unwrap();
    let run = |color: &str| {
        sprite()
            .current_dir(dir.path())
            .args([
                "recolor", "in.png", "--from", color, "--to", "1234ff", "--mask", "mask.png",
                "--out", "out.png",
            ])
            .output()
            .unwrap()
    };
    let output = dir.path().join("out.png");
    assert!(!run("#ffffff").status.success());
    assert!(!output.exists());
    assert!(run("#fA0102").status.success());
    assert!(!run("#fa0102").status.success());
    let bytes = fs::read(output).unwrap();
    let mut reader = Decoder::new(Cursor::new(bytes)).read_info().unwrap();
    let mut result = [0; 16];
    reader.next_frame(&mut result).unwrap();
    assert_eq!(&result[..4], &[18, 52, 255, 128]);
    assert_eq!(&result[4..], &input[4..]);
}

fn assist(query: &str) -> Command {
    let mut command = sprite();
    command.args([
        "assist",
        query,
        "--from",
        "ff8628",
        "--to",
        "4583ff",
        "--name",
        "얼음 횃불",
        "--request-id",
        REQUEST,
    ]);
    command
}

#[test]
fn assist_plan_only_resolves_one_approved_version() {
    let records = catalog(&[]);
    let plan = get(&mut assist("Torch"), vec![records.clone()]);
    assert!(plan.status.success());
    let text = String::from_utf8(plan.stdout).unwrap();
    assert!(text.contains(&format!("--submit --expect-id {LATEST}")));
    assert!(!text.contains("--request-id"));
    let pinned = get(
        assist(ASSET).args(["--expect-id", LATEST]),
        vec![records.clone()],
    );
    assert!(pinned.status.success());
    assert!(
        String::from_utf8(pinned.stdout)
            .unwrap()
            .trim_end()
            .ends_with("실행 옵션 --submit")
    );
    let stale = get(
        assist(ASSET).args(["--submit", "--expect-id", ID]),
        vec![records.clone()],
    );
    assert!(!stale.status.success());
    assert!(String::from_utf8_lossy(&stale.stderr).contains("예상한 승인 버전"));
    let mut data: serde_json::Value = serde_json::from_slice(&records).unwrap();
    data["versions"][2]["assetId"] = json!("108637b9-5b6a-48f7-9e50-9a58bc0d1089");
    let ambiguous = get(
        assist("Torch").arg("--submit"),
        vec![data.to_string().into_bytes()],
    );
    assert!(!ambiguous.status.success());
    assert!(String::from_utf8_lossy(&ambiguous.stderr).contains("여러 개"));
}

#[test]
fn assist_rejects_no_change_and_failed_hash_before_submission() {
    let input = png(&[1, 2, 3, 255]);
    for (bytes, why) in [(input.clone(), "교체할 픽셀"), (vec![42], "해시")] {
        let (result, _) = exchange(
            assist(ASSET).arg("--submit"),
            vec![catalog(&input), bytes],
            LATEST,
        );
        assert!(!result.status.success());
        assert!(String::from_utf8_lossy(&result.stderr).contains(why));
    }
}

#[test]
fn assist_submits_recolored_png_with_source_metadata_and_retry_key() {
    let input = png(&[255, 134, 40, 128]);
    let expected = png(&[69, 131, 255, 128]);
    let saved: serde_json::Value = serde_json::from_slice(&catalog(&expected)).unwrap();
    let submission = json!({"version":saved["versions"][0]})
        .to_string()
        .into_bytes();
    let (result, posted) = exchange(
        assist("Torch").args(["--submit", "--expect-id", LATEST]),
        vec![catalog(&input), input, submission],
        LATEST,
    );
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let text = String::from_utf8_lossy(&posted);
    for (key, value) in [
        ("requestId", REQUEST),
        ("derivedFrom", LATEST),
        ("name", "얼음 횃불"),
        ("author", "작가"),
        ("tags", "Torch"),
        ("license", "내부용"),
        ("source", "직접 제작"),
        ("frameWidth", "1"),
        ("frameHeight", "1"),
        ("fps", "12"),
    ] {
        assert!(
            text.contains(&format!("name=\"{key}\"\r\n\r\n{value}\r\n")),
            "{key}"
        );
    }
    assert!(!text.contains("name=\"baseId\""));
    assert!(posted.windows(expected.len()).any(|p| p == expected));
}
