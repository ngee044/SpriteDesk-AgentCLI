mod api;
mod pixels;

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::{Args, Parser, Subcommand};
use tempfile::NamedTempFile;
use uuid::Uuid;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const MAX_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Parser)]
#[command(version, about = "SpriteDesk 로컬 리소스 작업 보조 CLI")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// 최신 승인본의 이름·태그·규격 검색
    Find {
        #[arg(default_value = "")]
        query: String,
        /// 지정한 폴더 바로 아래의 PNG 파일명도 검색
        #[arg(long)]
        folder: Option<PathBuf>,
    },
    /// PNG 파일을 검수 후보로 제출
    Push {
        path: PathBuf,
        #[command(flatten)]
        metadata: Box<Upload>,
    },
    /// 승인본 검색부터 색상 변형과 파생 후보 제출까지 계획
    Assist(Assist),
    /// 승인본을 해시 검증 후 새 파일로 저장
    Pull {
        asset_id: Uuid,
        /// 생략 시 최신 승인본
        #[arg(long)]
        version: Option<u32>,
        #[arg(long)]
        out: PathBuf,
    },
    /// 로컬 PNG의 정확히 일치하는 RGB만 교체 (RRGGBB)
    Recolor {
        path: PathBuf,
        #[command(flatten)]
        change: ColorChange,
        #[arg(long)]
        out: PathBuf,
    },
}

#[derive(Args)]
struct ColorChange {
    #[arg(long, value_parser = pixels::rgb)]
    from: [u8; 3],
    #[arg(long, value_parser = pixels::rgb)]
    to: [u8; 3],
    /// 같은 크기의 PNG에서 알파가 0보다 큰 영역만 선택
    #[arg(long)]
    mask: Option<PathBuf>,
}

#[derive(Args)]
struct Assist {
    /// 검색어 또는 리소스 ID
    query: String,
    #[command(flatten)]
    change: ColorChange,
    /// 파생 리소스 이름
    #[arg(long)]
    name: String,
    /// 생략하면 원본 작성자 유지
    #[arg(long)]
    author: Option<String>,
    /// 최신 승인본의 버전 ID가 이 값과 다르면 중단
    #[arg(long)]
    expect_id: Option<Uuid>,
    /// 계획을 실행하고 파생 후보를 검수함에 제출
    #[arg(long)]
    submit: bool,
    /// 전송 재시도에 사용할 UUID
    #[arg(long)]
    request_id: Option<Uuid>,
}

#[derive(Args)]
struct Upload {
    #[arg(long)]
    name: String,
    #[arg(long)]
    author: String,
    #[arg(long)]
    source: String,
    #[arg(long)]
    license: String,
    #[arg(long, default_value = "")]
    tags: String,
    #[arg(long, requires = "frame_height")]
    frame_width: Option<u32>,
    #[arg(long, requires = "frame_width")]
    frame_height: Option<u32>,
    #[arg(long, default_value = "8", value_parser = clap::value_parser!(u8).range(1..=60))]
    fps: u8,
    /// 수정할 리소스의 현재 승인 버전 ID
    #[arg(long, conflicts_with = "derived_from")]
    base_id: Option<Uuid>,
    /// 파생 리소스가 참조할 원본 승인 버전 ID
    #[arg(long)]
    derived_from: Option<Uuid>,
    /// 전송 오류 후 같은 파일과 메타데이터로 재시도할 때 사용
    #[arg(long, default_value_t = Uuid::new_v4(), hide_default_value = true)]
    request_id: Uuid,
}

fn read_limited(input: impl Read) -> Result<Vec<u8>> {
    let mut buf = Vec::new();
    input.take(MAX_BYTES + 1).read_to_end(&mut buf)?;
    if buf.len() as u64 > MAX_BYTES {
        return Err("8 MiB 제한을 초과했습니다.".into());
    }
    Ok(buf)
}

fn save_new(path: &Path, bytes: &[u8]) -> Result<()> {
    let dir = path.parent().ok_or("출력 파일 이름이 필요합니다.")?;
    let mut file = NamedTempFile::new_in(dir)?;
    file.write_all(bytes)?;
    file.persist_noclobber(path)?;
    Ok(())
}

fn run(command: Command) -> Result<()> {
    match command {
        Command::Find { query, folder } => {
            let term = query.to_lowercase();
            if let Some(folder) = folder {
                for entry in fs::read_dir(folder)? {
                    let entry = entry?;
                    let name = entry.file_name();
                    let lower = name.to_string_lossy().to_lowercase();
                    if entry.file_type()?.is_file()
                        && lower.ends_with(".png")
                        && lower.contains(&term)
                    {
                        println!("[폴더] {:?}", entry.path());
                    }
                }
            }
            api::Server::local()?.find(&term)
        }
        Command::Push { path, metadata } => {
            api::Server::local()?.push(*metadata, read_limited(fs::File::open(path)?)?)
        }
        Command::Assist(plan) => api::Server::local()?.assist(plan),
        Command::Pull {
            asset_id,
            version,
            out,
        } => api::Server::local()?.pull(asset_id, version, &out),
        Command::Recolor { path, change, out } => {
            let (bytes, count) = pixels::recolor(read_limited(fs::File::open(path)?)?, change)?;
            save_new(&out, &bytes)?;
            println!("변경 {count}픽셀 · {out:?}");
            Ok(())
        }
    }
}

fn main() -> ExitCode {
    match run(Cli::parse().command) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("오류 · {error}");
            ExitCode::FAILURE
        }
    }
}
