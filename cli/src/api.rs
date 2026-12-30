use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

use reqwest::blocking::{Client, Response, multipart};
use reqwest::{Url, redirect};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{Assist, MAX_BYTES, Result, Upload, pixels, read_limited, save_new};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Version {
    id: Uuid,
    asset_id: Uuid,
    version: u32,
    status: String,
    name: String,
    author: String,
    license: String,
    source: String,
    tags: Vec<String>,
    width: u32,
    height: u32,
    frame_width: u32,
    frame_height: u32,
    fps: u8,
    sha256: String,
}

#[derive(Deserialize)]
struct Catalog {
    versions: Vec<Version>,
}

#[derive(Deserialize)]
struct Submission {
    version: Version,
}

pub struct Server {
    client: Client,
    catalog: String,
}

fn endpoint(base: &str) -> Result<String> {
    let url = Url::parse(base)?;
    if url.scheme() != "http"
        || !matches!(url.host_str(), Some("127.0.0.1" | "[::1]" | "localhost"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("SPRITEDESK_URL에는 로컬 HTTP 서버 주소만 허용합니다.".into());
    }
    Ok(format!("{url}api/sprites"))
}

fn response_bytes(response: Response) -> Result<Vec<u8>> {
    let status = response.status();
    let bytes = read_limited(response)?;
    if !status.is_success() {
        #[derive(Deserialize)]
        struct Failure {
            error: String,
        }
        let reason = serde_json::from_slice::<Failure>(&bytes)
            .map(|v| v.error)
            .unwrap_or_default();
        return Err(format!("서버 응답 {status} {reason:?}").into());
    }
    Ok(bytes)
}

impl Server {
    pub fn local() -> Result<Self> {
        let base =
            std::env::var("SPRITEDESK_URL").unwrap_or_else(|_| "http://127.0.0.1:3000".into());
        Ok(Self {
            catalog: endpoint(&base)?,
            client: Client::builder()
                .no_proxy()
                .redirect(redirect::Policy::none())
                .resolve("localhost", ([127, 0, 0, 1], 0).into())
                .timeout(Duration::from_secs(30))
                .build()?,
        })
    }

    fn approved(&self) -> Result<Vec<Version>> {
        let bytes = response_bytes(self.client.get(&self.catalog).send()?)?;
        let mut catalog: Catalog = serde_json::from_slice(&bytes)?;
        catalog.versions.retain(|v| v.status == "approved");
        Ok(catalog.versions)
    }

    fn matches(&self, query: &str) -> Result<Vec<Version>> {
        let mut latest = BTreeMap::new();
        for item in self.approved()? {
            if latest
                .get(&item.asset_id)
                .is_none_or(|v: &Version| v.version < item.version)
            {
                latest.insert(item.asset_id, item);
            }
        }
        let asset = query.parse::<Uuid>().ok();
        Ok(latest
            .into_values()
            .filter(|item| {
                if let Some(id) = asset {
                    return id == item.asset_id;
                }
                format!("{}x{}", item.width, item.height).contains(query)
                    || item.name.to_lowercase().contains(query)
                    || item
                        .tags
                        .iter()
                        .any(|tag| tag.to_lowercase().contains(query))
            })
            .collect())
    }

    pub fn find(&self, query: &str) -> Result<()> {
        for item in self.matches(query)? {
            println!(
                "[승인] {:?}  {}x{}  v{}  asset={}  id={}",
                item.name, item.width, item.height, item.version, item.asset_id, item.id
            );
        }
        Ok(())
    }

    pub fn assist(&self, plan: Assist) -> Result<()> {
        if plan.query.trim().is_empty() || plan.name.trim().is_empty() {
            return Err("검색어와 파생 리소스 이름은 비워 둘 수 없습니다.".into());
        }
        if plan.change.from == plan.change.to {
            return Err("두 색상이 같습니다.".into());
        }
        let matches = self.matches(&plan.query.trim().to_lowercase())?;
        let original = match matches.as_slice() {
            [one] => one,
            [] => return Err("대상 승인본을 찾을 수 없습니다.".into()),
            _ => {
                return Err(
                    "승인본이 여러 개입니다. find로 확인한 리소스 ID를 검색어로 지정하세요.".into(),
                );
            }
        };
        if plan.expect_id.is_some_and(|id| id != original.id) {
            return Err("예상한 승인 버전과 다릅니다. 계획을 다시 확인하세요.".into());
        }
        let color = |[r, g, b]: [u8; 3]| format!("#{r:02x}{g:02x}{b:02x}");
        let area = plan
            .change
            .mask
            .as_ref()
            .map_or_else(|| "시트 전체".to_string(), |m| format!("마스크 {m:?}"));
        println!(
            "원본 {:?} v{} · asset={} · id={}",
            original.name, original.version, original.asset_id, original.id
        );
        println!(
            "계획 · SHA-256 검증 → {area} {} → {} → {:?} 파생 후보 제출",
            color(plan.change.from),
            color(plan.change.to),
            plan.name
        );
        let request_id = plan.request_id.unwrap_or_else(Uuid::new_v4);
        if !plan.submit {
            let mut options = String::from("--submit");
            if plan.expect_id.is_none() {
                options.push_str(&format!(" --expect-id {}", original.id));
            }
            if plan.request_id.is_none() {
                options.push_str(&format!(" --request-id {request_id}"));
            }
            println!("계획만 확인했습니다. 실행 옵션 {options}");
            return Ok(());
        }
        let (bytes, count) = pixels::recolor(self.download(original)?, plan.change)?;
        println!("변경 {count}픽셀");
        self.push(
            Upload {
                name: plan.name,
                author: plan.author.unwrap_or_else(|| original.author.clone()),
                source: original.source.clone(),
                license: original.license.clone(),
                tags: original.tags.join(","),
                frame_width: Some(original.frame_width),
                frame_height: Some(original.frame_height),
                fps: original.fps,
                base_id: None,
                derived_from: Some(original.id),
                request_id,
            },
            bytes,
        )
    }

    pub fn pull(&self, asset: Uuid, number: Option<u32>, out: &Path) -> Result<()> {
        let item = self
            .approved()?
            .into_iter()
            .filter(|v| v.asset_id == asset && number.is_none_or(|n| n == v.version))
            .max_by_key(|v| v.version)
            .ok_or("대상 승인본을 찾을 수 없습니다.")?;
        save_new(out, &self.download(&item)?)?;
        println!("{:?} v{} · {out:?}", item.name, item.version);
        Ok(())
    }

    fn download(&self, item: &Version) -> Result<Vec<u8>> {
        let url = format!("{}/{}/png", self.catalog, item.id);
        let bytes = response_bytes(self.client.get(url).send()?)?;
        if format!("{:x}", Sha256::digest(&bytes)) != item.sha256 {
            return Err("다운로드한 파일과 승인본의 해시가 일치하지 않습니다.".into());
        }
        Ok(bytes)
    }

    pub fn push(&self, item: Upload, bytes: Vec<u8>) -> Result<()> {
        if bytes.len() as u64 > MAX_BYTES {
            return Err("업로드할 PNG가 8 MiB 제한을 초과했습니다.".into());
        }
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err("PNG 파일만 제출할 수 있습니다.".into());
        }
        let digest = format!("{:x}", Sha256::digest(&bytes));
        let file = multipart::Part::bytes(bytes)
            .file_name("sprite.png")
            .mime_str("image/png")?;
        let mut form = multipart::Form::new()
            .text("name", item.name)
            .text("author", item.author)
            .text("source", item.source)
            .text("license", item.license)
            .text("tags", item.tags)
            .text("fps", item.fps.to_string())
            .text("requestId", item.request_id.to_string())
            .part("file", file);
        if let (Some(w), Some(h)) = (item.frame_width, item.frame_height) {
            form = form
                .text("frameWidth", w.to_string())
                .text("frameHeight", h.to_string());
        }
        if let Some(base) = item.base_id {
            form = form.text("baseId", base.to_string());
        }
        if let Some(origin) = item.derived_from {
            form = form.text("derivedFrom", origin.to_string());
        }
        eprintln!("재전송 시 --request-id {}", item.request_id);
        let reply = response_bytes(self.client.post(&self.catalog).multipart(form).send()?)?;
        let saved = serde_json::from_slice::<Submission>(&reply)?.version;
        if saved.sha256 != digest {
            return Err("서버에 등록된 후보와 원본 파일의 해시가 일치하지 않습니다.".into());
        }
        println!(
            "{:?} v{} · {:?} · asset={} · id={}",
            saved.name, saved.version, saved.status, saved.asset_id, saved.id
        );
        Ok(())
    }
}
