//! A deterministic staged folder for tools/wasm-publication.mjs.
//! The fixture contains no credentials, approvals, or signed transactions.
use ipfs_core::Cid;
use psibase::{services::common_api, AccountNumber, Subaccount, ToServiceSchema};

#[test]
fn publication_fixtures() {
    let mut releases = vec![];
    for n in 0..=2 {
        let account = AccountNumber::from_exact("alice").unwrap();
        let mut code = serde_json::json!({});
        let mut release = vec![
            (
                "site/index.html".to_owned(),
                b"<title>Hello</title>".to_vec(),
            ),
            (
                "profile.json".to_owned(),
                br#"{"name":"Shop","summary":"Test release","category":"tools"}"#.to_vec(),
            ),
        ];
        for (i, role) in ["service", "query"].into_iter().take(n).enumerate() {
            let path = format!("server/{role}.wasm");
            code[&path] = serde_json::json!(if i == 0 { "" } else { "+1" });
            let mut schema = common_api::Wrapper::actions_schema();
            schema.service = account.with_subaccount(Subaccount(i as u8));
            release.push((path, b"\0asm\x01\0\0\0".to_vec()));
            release.push((
                format!("server/{role}.schema.json"),
                psio::to_ijson(&schema).into_bytes(),
            ));
        }
        let manifest = serde_json::json!({"account":"alice","code":code});
        release.push((
            "psibase.json".to_owned(),
            serde_json::to_vec(&manifest).unwrap(),
        ));
        let mut entries = vec![];
        let mut files = vec![];
        let mut total = 0u64;
        let mut rows = serde_json::json!({});
        for (name, data) in release {
            let cid = Cid::of_chunk(&data);
            let size = data.len() as u64;
            total += size;
            entries.push((name.clone(), size, cid.digest));
            files.push((name.clone(), cid, size));
            rows[&name] = serde_json::json!({"id":cid.to_string(),"data":data});
        }
        let build = ("alice".to_string(), "release".to_string(), total, entries);
        let cid = ipfs_core::build_folders(&files, &[])
            .unwrap()
            .pop()
            .unwrap()
            .cid;
        releases.push(
            serde_json::json!({"cid":cid.to_string(),"files":rows,"build":psio::to_pssz(&build)}),
        );
    }
    if let Some(path) = std::env::var_os("PSIDE_PUBLICATION_FIXTURE") {
        std::fs::write(path, serde_json::to_vec(&releases).unwrap()).unwrap();
    }
}
