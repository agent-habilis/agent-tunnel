//! What the tasks share.

mod git;
pub(crate) mod output;
mod repo;
mod tools;

pub(crate) use git::{git, without_git_variables};
pub(crate) use repo::{WASM_CRATE, repo_root};
pub(crate) use tools::{
    bun_workspace, ensure_installed, has_bun, has_wasm_target, sweep_stale_artifacts, wasm_clang,
};
