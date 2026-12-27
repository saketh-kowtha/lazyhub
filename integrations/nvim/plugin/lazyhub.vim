" lazyhub.vim - Vim shim (#716 D5). Commands only; logic is in autoload/lazyhub.vim.
" Neovim loads lua/lazyhub instead, so this file stops there.
if has('nvim') | finish | endif
if exists('g:loaded_lazyhub_vim') || v:version < 802 | finish | endif
let g:loaded_lazyhub_vim = 1
command! -nargs=0 LazyHub call lazyhub#open()
command! -nargs=0 LazyHubPR call lazyhub#pr()
command! -nargs=0 LazyHubBlame call lazyhub#blame()
command! -nargs=1 -complete=customlist,lazyhub#complete LazyHubQf call lazyhub#qf(<q-args>)
