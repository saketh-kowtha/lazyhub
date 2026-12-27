" The plugin loads once: a second source is a no-op and the commands exist.
execute 'set rtp^=' . fnameescape($LH_PLUG_DIR)
runtime plugin/lazyhub.vim
runtime plugin/lazyhub.vim
call assert_equal(1, g:loaded_lazyhub_vim)
call assert_true(exists(':LazyHubQf') > 0)
call assert_true(exists(':LazyHub') > 0)
call assert_true(exists(':LazyHubPR') > 0)
call assert_true(exists(':LazyHubBlame') > 0)

if !empty(v:errors)
  call writefile(v:errors, '/dev/stderr')
  cquit
endif
qall!
