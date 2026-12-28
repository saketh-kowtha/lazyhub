" The branch's PR lookup (#757), seen through :LazyHubQf evidence, which asks for it first. The stub gh
" is switched with $LH_PR_CASE; the stub log shows which PR number evidence was run for.
execute 'set rtp^=' . fnameescape($LH_PLUG_DIR)
runtime plugin/lazyhub.vim
let g:lazyhub_cmd = [$LH_BIN]

function! s:count_evidence(pr, wait) abort
  for l:i in range(a:wait)
    if index(readfile(getenv('LH_STUB_LOG')), 'evidence ' . a:pr . ' --json') >= 0
      return 1
    endif
    call getchar(0)
    sleep 20m
  endfor
  return 0
endfunction

" The contributor's own fork PR (head owner Alice, the branch pushes to alice/cli) is accepted;
" the stranger's PR 99 listed first is not.
call setenv('LH_PR_CASE', 'fork')
LazyHubQf checks
call assert_equal(1, s:count_evidence(77, 300))
call assert_equal(0, index(readfile(getenv('LH_STUB_LOG')), 'evidence 99 --json') >= 0)

" Only a stranger's fork PR: no PR is run for.
call writefile([], getenv('LH_STUB_LOG'))
call setenv('LH_PR_CASE', 'stranger')
LazyHubQf checks
call assert_equal(0, s:count_evidence(99, 100))

if !empty(v:errors)
  call writefile(v:errors, '/dev/stderr')
  cquit
endif
qall!
