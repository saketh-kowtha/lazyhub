" A missing binary gives one error that names the install command; an unknown kind (comments has no CLI source) is a usage error.
execute 'set rtp^=' . fnameescape($LH_PLUG_DIR)
runtime plugin/lazyhub.vim
let g:lazyhub_cmd = ['lazyhub-not-installed-716']

let s:msg = ''
try
  LazyHubQf why-red
catch
  let s:msg = v:exception
endtry
call assert_match('npm i -g lazyhub', s:msg)
call assert_equal([], getqflist())

let g:lazyhub_cmd = [$LH_BIN]
LazyHubQf comments
call assert_match('usage: :LazyHubQf checks|why-red', execute('messages'))

if !empty(v:errors)
  call writefile(v:errors, '/dev/stderr')
  cquit
endif
qall!
