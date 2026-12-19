pub mod camera;
pub mod discovery;
pub mod history;
pub mod reports;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
