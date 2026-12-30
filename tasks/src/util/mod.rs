//! What the tasks share.

mod claim;
mod git;
pub(crate) mod output;
mod repo;
mod tools;

pub(crate) use claim::{
    Claim, WORKSPACES, Workspace, claim_target, local_crates, lock_alone, remove_crates,
    target_folder_with_the_builds,
};
pub(crate) use git::{git, without_git_variables};
pub(crate) use repo::{WASM_CRATE, repo_root};
pub(crate) use tools::{bun_workspace, ensure_installed, has_bun, has_wasm_target, wasm_clang};
