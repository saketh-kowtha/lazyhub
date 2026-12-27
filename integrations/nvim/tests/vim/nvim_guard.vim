" Run under Neovim by run.sh: the Vim shim must do nothing there.
" Writes "<g:loaded_lazyhub_vim exists> <:LazyHubQf exists>" to $LH_OUT. Expected: "0 0".
execute 'source ' . fnameescape($LH_PLUG_FILE)
call writefile([string(exists('g:loaded_lazyhub_vim')) . ' ' . string(exists(':LazyHubQf'))], $LH_OUT)
qall!
