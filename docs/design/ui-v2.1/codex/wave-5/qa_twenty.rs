mod common;
use common::gmhs_fixture::GmhsSyntheticFixture;
use serde_json::json;
#[test]
fn twenty_fixture(){
 let mut fixture=GmhsSyntheticFixture::new();
 fixture.set_edition(2);
 let q=fixture.sync_bundle["payload"]["questions"].as_array_mut().unwrap();
 for i in 6..=20 {
   let mut item=q[4].clone();
   item["id"]=json!(format!("LAB-Q{i:02}"));
   item["stem"]=json!(format!("QA {i}. Identify mock pattern 5."));
   q.push(item);
 }
 fixture.write_zip(&std::env::current_dir().unwrap().join("twenty.zip"));
}
