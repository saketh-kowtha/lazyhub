" :LazyHubQf fills the quickfix list from the stubbed lazyhub, with control chars stripped.
execute 'set rtp^=' . fnameescape($LH_PLUG_DIR)
runtime plugin/lazyhub.vim
let g:lazyhub_cmd = [$LH_BIN]

" Under -es the event loop runs only while input is read. run.sh keeps stdin open, so
" getchar(0) lets the job callbacks fire until the quickfix title shows up.
function! s:wait_for_title(title) abort
  for l:i in range(300)
    if getqflist({'title': 0}).title ==# a:title
      return
    endif
    call getchar(0)
    sleep 20m
  endfor
endfunction

" why-red: one entry per changed line the log points at.
LazyHubQf why-red
call s:wait_for_title('lazyhub why-red')
let s:items = getqflist()
call assert_equal(1, len(s:items))
call assert_equal('src/a.js', bufname(s:items[0].bufnr))
call assert_equal(3, s:items[0].lnum)
call assert_match('build', s:items[0].text)
call assert_match('test', s:items[0].text)
call assert_equal(-1, match(s:items[0].text, '[\x01-\x1f\x7f\u0080-\u009f]'))
call assert_equal(-1, stridx(s:items[0].text, "\e"))

" checks: one entry per attention reason (evidence record).
call setqflist([], 'r')
LazyHubQf checks
call s:wait_for_title('lazyhub checks')
let s:items = getqflist()
call assert_equal(1, len(s:items))
call assert_match('stale', s:items[0].text)
call assert_equal(-1, match(s:items[0].text, '[\x01-\x1f\x7f\u0080-\u009f]'))
call assert_equal(-1, stridx(s:items[0].text, "\e"))

" Both calls ran the stub with an argv list, not a shell string.
let s:log = readfile(getenv('LH_STUB_LOG'))
call assert_true(index(s:log, 'why-red 7 --json') >= 0)
call assert_true(index(s:log, 'evidence 7 --json') >= 0)

if !empty(v:errors)
  call writefile(v:errors, '/dev/stderr')
  cquit
endif
qall!
