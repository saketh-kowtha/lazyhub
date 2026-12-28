" lazyhub.vim - Vim shim for lazyhub (#716 D5). Legacy Vimscript, not vim9script.
" Needs Vim 8.2 with +job and +terminal (or Vim 9). Every process is an argv LIST run by
" job_start: no shell, system(), :! or exe with data. Output is sanitized before display.

let s:save_cpo = &cpo
set cpo&vim

let s:install = 'lazyhub binary not found. Install it with: npm i -g lazyhub'

" Control characters (ESC, CSI, OSC, BEL, CR, LF, TAB, DEL) and C1 controls become spaces.
function! s:sanitize(text) abort
  return strcharpart(substitute(a:text, '[\x01-\x1f\x7f\u0080-\u009f]', ' ', 'g'), 0, 300)
endfunction

function! s:str(value) abort
  return type(a:value) == v:t_string ? s:sanitize(a:value) : ''
endfunction

function! s:list(value) abort
  return type(a:value) == v:t_list ? a:value : []
endfunction

function! s:say(msg) abort
  echohl WarningMsg | echomsg '[lazyhub] ' . s:sanitize(a:msg) | echohl None
endfunction

function! s:pos_int(n) abort
  return type(a:n) == v:t_number && a:n > 0 && a:n < 2147483648
endfunction

" The argv prefix from g:lazyhub_cmd (a list, default ['lazyhub']). Throws if unusable.
function! s:bin() abort
  let l:cmd = get(g:, 'lazyhub_cmd', ['lazyhub'])
  if type(l:cmd) != v:t_list || empty(l:cmd) || type(l:cmd[0]) != v:t_string
    echoerr 'g:lazyhub_cmd must be a non-empty list of strings, e.g. ["lazyhub"]'
  endif
  if !executable(l:cmd[0])
    echoerr s:install
  endif
  return copy(l:cmd)
endfunction

function! s:decode(lines) abort
  try
    return json_decode(join(a:lines, "\n"))
  catch
    return {}
  endtry
endfunction

" Run argv (a list) asynchronously. cb(exit_code, output_lines) runs once the exit and the
" output have both closed. cwd '' means the current directory.
function! s:run(argv, cwd, cb) abort
  let l:st = {'out': [], 'code': -1, 'left': 2, 'cb': a:cb}
  let l:job = job_start(a:argv, {
        \ 'in_io': 'null', 'err_io': 'null', 'out_mode': 'nl',
        \ 'cwd': a:cwd ==# '' ? getcwd() : a:cwd,
        \ 'out_cb': function('s:on_out', [l:st]),
        \ 'exit_cb': function('s:on_exit', [l:st]),
        \ 'close_cb': function('s:on_close', [l:st]),
        \ })
  if job_status(l:job) ==# 'fail'
    call a:cb(-1, [])
  endif
endfunction

function! s:on_out(st, ch, msg) abort
  call add(a:st.out, a:msg)
endfunction

function! s:on_exit(st, job, code) abort
  let a:st.code = a:code | call s:on_close(a:st, 0)
endfunction

function! s:on_close(st, ch) abort
  let a:st.left -= 1
  if a:st.left == 0 | call a:st.cb(a:st.code, a:st.out) | endif
endfunction

" The PR for the current branch (the lookup the Lua :LazyHubPR falls back to; own-repository PRs only). cb(pr), 0 if none.
function! s:current_pr(cb) abort
  call s:run(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], '', function('s:on_branch', [a:cb]))
endfunction

function! s:on_branch(cb, code, out) abort
  let l:branch = trim(join(a:out, "\n"))
  if a:code != 0 || l:branch ==# '' || l:branch ==# 'HEAD' || l:branch[:0] ==# '-' | call a:cb(0) | return | endif
  call s:run(['gh', 'pr', 'list', '--head', l:branch, '--json', 'number,isCrossRepository,headRepositoryOwner', '--limit', '30'], '',
        \ function('s:on_pr_list', [a:cb, l:branch]))
endfunction

" The first PR whose head is this repository, or (owner given) whose head repository belongs to
" that owner; 0 if none. A same-named branch in a stranger's fork is not ours (#757).
function! s:pick_pr(list, owner) abort
  if type(a:list) != v:t_list | return 0 | endif
  for l:item in a:list
    if type(l:item) != v:t_dict | continue | endif
    let l:head = get(l:item, 'headRepositoryOwner', 0)
    let l:login = type(l:head) == v:t_dict ? get(l:head, 'login', '') : ''
    if get(l:item, 'isCrossRepository', 1) is v:false
          \ || (a:owner !=# '' && type(l:login) == v:t_string && tolower(l:login) ==# tolower(a:owner))
      let l:pr = get(l:item, 'number', 0)
      return s:pos_int(l:pr) ? l:pr : 0
    endif
  endfor
  return 0
endfunction

function! s:on_pr_list(cb, branch, code, out) abort
  let l:list = s:decode(a:out)
  let l:pr = s:pick_pr(l:list, '')
  if l:pr > 0 || a:code != 0 || type(l:list) != v:t_list || empty(l:list)
    call a:cb(l:pr) | return
  endif
  " Only fork PRs: the contributor's own fork PR still counts, so find where the branch pushes.
  call s:run(['git', 'rev-parse', '--abbrev-ref', a:branch . '@{push}'], '',
        \ function('s:on_push_ref', [a:cb, l:list]))
endfunction

function! s:on_push_ref(cb, list, code, out) abort
  if a:code != 0 | call a:cb(0) | return | endif
  let l:ref = trim(join(a:out, "\n"))
  call s:run(['git', 'remote', '-v'], '', function('s:on_remotes', [a:cb, a:list, l:ref]))
endfunction

" Owner of the remote `ref` ("fork/feat") starts with, from `git remote -v` output; the longest name wins.
function! s:push_owner(ref, remotes) abort
  let l:best = '' | let l:url = ''
  for l:line in a:remotes
    let l:m = matchlist(l:line, '^\(\S\+\)\s\+\(\S\+\)')
    if !empty(l:m) && a:ref[: len(l:m[1])] ==# l:m[1] . '/' && len(l:m[1]) > len(l:best)
      let l:best = l:m[1] | let l:url = l:m[2]
    endif
  endfor
  let l:o = matchlist(l:url, '^\a[a-zA-Z0-9+.-]*://[^/]\+/\([^/[:space:]]\+\)/[^/[:space:]]\+/\?$')
  if empty(l:o) | let l:o = matchlist(l:url, '^[^/@[:space:]]\+@[^:/[:space:]]\+:\([^/[:space:]]\+\)/[^/[:space:]]\+/\?$') | endif
  return empty(l:o) ? '' : l:o[1]
endfunction

function! s:on_remotes(cb, list, ref, code, out) abort
  call a:cb(a:code != 0 ? 0 : s:pick_pr(a:list, s:push_owner(a:ref, a:out)))
endfunction

" Open lazyhub in a popup (g:lazyhub_float, when popups exist) or a split. pr > 0 sets
" GHUI_PR and GHUI_VIEW=diff through env(1), as the Lua :LazyHubPR does.
function! s:open_term(pr) abort
  let l:argv = s:bin()
  if s:pos_int(a:pr) | let l:argv = ['env', 'GHUI_PR=' . a:pr, 'GHUI_VIEW=diff'] + l:argv | endif
  if !has('terminal') | echoerr 'lazyhub needs Vim built with +terminal' | endif
  if get(g:, 'lazyhub_float', 0) && exists('*popup_create')
    let l:buf = term_start(l:argv, {'hidden': 1, 'term_finish': 'close'})
    call popup_create(l:buf, {'border': [], 'minwidth': &columns * 8 / 10, 'minheight': &lines * 8 / 10, 'pos': 'center', 'moved': 'any'})
  else
    botright new
    call term_start(l:argv, {'curwin': 1, 'term_finish': 'close'})
  endif
endfunction

function! lazyhub#open() abort
  call s:open_term(0)
endfunction

function! lazyhub#pr() abort
  call s:bin()
  call s:current_pr(function('s:on_pr'))
endfunction

function! s:on_pr(pr) abort
  if !s:pos_int(a:pr) | call s:say('no open PR for this branch') | endif
  call s:open_term(a:pr)
endfunction

" Open lazyhub on the PR that introduced the current line (git blame, then the commit's PR on GitHub).
function! lazyhub#blame() abort
  call s:bin()
  let l:file = fnamemodify(bufname('%'), ':p')
  if l:file ==# '' | call s:say('buffer has no file') | return | endif
  let l:line = line('.')
  call s:run(['git', 'blame', '-L', printf('%d,%d', l:line, l:line), '--porcelain', '--', l:file],
        \ fnamemodify(l:file, ':h'), function('s:on_blame', [fnamemodify(l:file, ':h')]))
endfunction

" The PR that brought the commit in, merged or open (squash merges included); gh fills
" {owner}/{repo} from the repository the file is in.
function! s:on_blame(dir, code, out) abort
  let l:sha = matchstr(join(a:out, "\n"), '^\x\{7,64}')
  if a:code != 0 || l:sha ==# '' || l:sha =~# '^0\+$' | call s:say('could not determine commit for this line') | return | endif
  call s:run(['gh', 'api', 'repos/{owner}/{repo}/commits/' . l:sha . '/pulls', '--jq', '.[0].number // empty'],
        \ a:dir, function('s:on_blame_pr', [l:sha]))
endfunction

function! s:on_blame_pr(sha, code, out) abort
  let l:pr = str2nr(trim(join(a:out, "\n")))
  if !s:pos_int(l:pr) | call s:say('no PR found for commit ' . a:sha[:7]) | let l:pr = 0 | endif
  call s:open_term(l:pr)
endfunction

function! lazyhub#complete(arglead, cmdline, cursorpos) abort
  return filter(['checks', 'why-red'], 'v:val =~# "^" . a:arglead')
endfunction

" :LazyHubQf {checks|why-red}
function! lazyhub#qf(kind) abort
  if index(['checks', 'why-red'], a:kind) < 0 | call s:say('usage: :LazyHubQf checks|why-red') | return | endif
  call s:bin()
  call s:current_pr(function('s:on_qf_pr', [a:kind]))
endfunction

function! s:on_qf_pr(kind, pr) abort
  if !s:pos_int(a:pr) | call s:say('no open PR for this branch') | return | endif
  " checks reads the evidence record (attention reasons); why-red reads the failing checks.
  let l:sub = a:kind ==# 'checks' ? 'evidence' : 'why-red'
  call s:run(s:bin() + [l:sub, string(a:pr), '--json'], '', function('s:on_qf', [a:kind]))
endfunction

function! s:on_qf(kind, code, out) abort
  let l:doc = s:decode(a:out)
  if type(l:doc) != v:t_dict || empty(l:doc) | call s:say('lazyhub returned no JSON (exit ' . a:code . ')') | return | endif
  if has_key(l:doc, 'error')
    call s:say('lazyhub ' . a:kind . ': ' . s:str(get(get(l:doc, 'error', {}), 'message', '')))
    return
  endif
  let l:data = get(l:doc, 'data', {})
  call setqflist(a:kind ==# 'checks' ? s:items_evidence(l:data) : s:items_why_red(l:data), 'r')
  call setqflist([], 'a', {'title': 'lazyhub ' . a:kind})
  copen
endfunction

" Evidence: one entry per attention reason.
function! s:items_evidence(data) abort
  let l:items = []
  for l:a in s:list(get(get(a:data, 'record', {}), 'attention', []))
    let l:text = s:str(get(l:a, 'code', '')) . ': ' . s:str(get(l:a, 'fact', ''))
    call add(l:items, {'text': trim(l:text . ' ' . s:str(get(l:a, 'detail', '')))})
  endfor
  return l:items
endfunction

" Why-red: one entry per failing check, plus one per PR-changed line its log points at.
function! s:items_why_red(data) abort
  let l:items = []
  for l:c in s:list(get(a:data, 'checks', []))
    let l:head = s:str(get(l:c, 'name', '')) . ': ' . s:str(get(l:c, 'failing_step', ''))
    let l:hits = s:list(get(get(l:c, 'likely_changed_lines', {}), 'items', []))
    if empty(l:hits) | call add(l:items, {'text': l:head}) | endif
    for l:h in l:hits
      let l:e = {'text': l:head . ' | ' . s:str(get(l:h, 'code', '')), 'filename': s:str(get(l:h, 'path', ''))}
      if s:pos_int(get(l:h, 'line', 0)) | let l:e.lnum = l:h.line | endif
      call add(l:items, l:e)
    endfor
  endfor
  return l:items
endfunction

let &cpo = s:save_cpo
unlet s:save_cpo
