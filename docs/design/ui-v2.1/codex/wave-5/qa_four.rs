mod common;
use common::gmhs_fixture::GmhsSyntheticFixture;
use serde_json::json;
#[test]
fn four_fixture() {
 let mut f=GmhsSyntheticFixture::new();
 f.case_registry["cases"]["LAB-CASE"]["scenarioBase"]=json!("Four synthetic exercises. QA.");
 f.case_registry["cases"]["LAB-CASE"]["questionIds"]=json!(["LAB-Q1","LAB-Q2","LAB-Q3","LAB-Q4"]);
 for i in 1..=4{
  let id=format!("LAB-Q{i}");
  f.case_registry["items"][&id]=json!({"caseGroupId":"LAB-CASE","caseStep":i,"caseTotalSteps":4,"stepNewInfo":format!("Open geometric tile {i}.")});
  f.question_mut(&id).insert("vitals".into(),json!({"enabled":true,"abgOrLabs":[{"flag":"demo","label":"vector length","value":"3 units"}]}));
 }
 f.write_zip(&std::env::current_dir().unwrap().join("four.zip"));
}
