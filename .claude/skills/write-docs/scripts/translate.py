#!/usr/bin/env python3
"""EN -> KO translation helper for /write-docs (English is the source; docs/AGENTS.md).

  brief <out.md> <page>...   write a self-contained brief: the template beside this script, the full
                             glossary table from docs/AGENTS.md, the KO page titles to use as link text,
                             the keep-as-is rules, the output format and the EN pages.
  apply <codex-out.md>       write the translated KO pages, then put back what the translator must not
                             change, taken from the KO pages at git HEAD: link targets (KO fragments
                             included), <a id> blocks, the hidden moved-anchors block, KO slugs as {#id}
                             where a heading's wording changed, and <strong> for bold before a particle.
                             Fails loudly when the structures differ.

<page> is a docs path without extension under docs/, e.g. get-started/quick-start.

Translate with Codex (maintainers; default model gpt-6.1-terra) or by hand. Run Codex outside the
repo so it does not load the root AGENTS.md, read-only, with the model named:
  codex exec -m gpt-6.1-terra -s read-only --skip-git-repo-check --ephemeral -C <empty dir> -o <out> - < brief
"""
import pathlib, re, subprocess, sys

ROOT = pathlib.Path(subprocess.run(['git', 'rev-parse', '--show-toplevel'], cwd=pathlib.Path(__file__).parent,
                                   capture_output=True, text=True, check=True).stdout.strip())
DOCS = ROOT / 'docs'
TEMPLATE = pathlib.Path(__file__).resolve().parent.parent / 'translate-brief.md'


def sidebar_titles():
    """(EN title, KO title) from each page's frontmatter, for every EN page with a KO twin."""
    title = lambda t: (re.search(r'^title: *"?(.+?)"?\s*$', t, re.M) or re.search(r'^# (.+?)( \{#.*)?$', t, re.M)).group(1)
    pairs = []
    for en in sorted(DOCS.rglob('*.md')):
        rel = en.relative_to(DOCS)
        if rel.parts[0] in ('ko', 'node_modules', '.vitepress') or rel.name in ('AGENTS.md', 'CLAUDE.md', 'index.md'):
            continue
        ko = DOCS / 'ko' / rel
        if ko.exists():
            pairs.append((title(en.read_text()), title(ko.read_text())))
    # Sidebar labels win: a link's text should read like the sidebar entry it leads to
    cfg = (DOCS / '.vitepress/config.ts').read_text()
    en = cfg[cfg.index('const enSidebar'):cfg.index('const koSidebar')]
    ko = cfg[cfg.index('const koSidebar'):]
    ko = ko[:ko.index('\nfunction ')] if '\nfunction ' in ko else ko
    pick = lambda s: re.findall(r"text: '([^']+)',\s*link: '([^']+)'", s)
    ko_by_link = {link.removeprefix('/ko'): text for text, link in pick(ko)}
    side = [(text, ko_by_link[link]) for text, link in pick(en) if link in ko_by_link and text not in ('Overview',)]
    seen = {e for e, _ in side}
    return [(e, k) for e, k in side if e != k] + [(e, k) for e, k in pairs if e != k and e not in seen]


def brief(out, pages):
    head = TEMPLATE.read_text()
    head = head[head.index('\n', head.index('-->')) + 1:] if head.startswith('<!--') else head  # drop the usage comment
    rules = (DOCS / 'AGENTS.md').read_text()
    table = rules[rules.index('| 개념 | KO 산문'):]
    table = table[:table.index('\n\n')]
    # The sentence rules too, so a change to them reaches the translator without editing the template.
    sentences = rules[rules.index('### 문장'):rules.index('#### 보조 본문')].replace('### 문장', '## 문장 원칙 (docs/AGENTS.md)', 1)
    titles = ' / '.join(f'{e} → {k}' for e, k in sidebar_titles())
    outfmt = '## 출력 형식\n파일들을 아래처럼 이어서 출력하고, 그 밖의 설명은 쓰지 마라.\n\n' + ''.join(
        f'===== ko/{p}.md =====\n(파일 내용)\n' for p in pages)
    body = '## 원문\n' + ''.join(f'===== {p}.md =====\n' + (DOCS / f'{p}.md').read_text() for p in pages)
    pathlib.Path(out).write_text(
        head.rstrip('\n') + '\n\n' + sentences.rstrip('\n') + '\n\n## 용어집 (docs/AGENTS.md, KO 산문 열을 쓴다. 쓰지 않는 표기 열은 쓰지 마라)\n' + table
        + f'\n\n## 한국어 페이지 제목 (링크 글자)\n{titles}\n\n' + outfmt + '\n' + body)


LINK = re.compile(r'\]\(([^)]+)\)')
HEAD = re.compile(r'^#{1,6} ')


def heading_lines(text):
    """Line numbers of the H2–H6 headings, skipping fenced code (a `## Example` inside ``` is not a heading)."""
    out, fence = [], None
    for i, l in enumerate(text.split('\n')):
        m = re.match(r'^\s*(`{3,}|~{3,})', l)
        if m and (fence is None or m.group(1)[0] == fence[0] and len(m.group(1)) >= len(fence)):
            fence = None if fence else m.group(1)
            continue
        if fence is None and HEAD.match(l) and not l.startswith('# '):
            out.append(i)
    return out


def heading_ids(text):
    """Each heading's id in order: the explicit {#id}, else VitePress's slug of its text."""
    lines = text.split('\n')
    out = []
    for i in heading_lines(text):
        m = re.search(r'\{#([^}]+)\}\s*$', lines[i])
        out.append(m.group(1) if m else slug(lines[i]))
    return out


def with_id(text, line_no, hid):
    """`text` with `{#hid}` appended to one line, addressed by number: two headings translated alike stay apart."""
    lines = text.split('\n')
    lines[line_no] = f'{lines[line_no]} {{#{hid}}}'
    return '\n'.join(lines)


def ko_link(target, page):
    """An EN link target as the KO page links it."""
    if re.match(r'^(https?:|mailto:)', target):
        return target
    path, _, frag = target.partition('#')
    if not path:                                   # same-page anchor
        src = page
    else:
        src = path.lstrip('/').removesuffix('/') or 'index'
        path = '/ko' + path if not path.startswith('/ko') else path
    if frag:
        en_f, ko_f = DOCS / f'{src}.md', DOCS / 'ko' / f'{src}.md'
        if en_f.exists() and ko_f.exists():
            show = lambda rel: subprocess.run(['git', 'show', f'HEAD:docs/{rel}'], cwd=ROOT, capture_output=True, text=True).stdout
            # Both sides at HEAD, so a heading reordered in the EN being translated cannot shift the pairing.
            e_ids, k_ids = heading_ids(show(f'{src}.md') or en_f.read_text()), heading_ids(show(f'ko/{src}.md') or ko_f.read_text())
            if frag in e_ids and frag not in k_ids and len(e_ids) == len(k_ids):
                frag = k_ids[e_ids.index(frag)]
    return path + ('#' + frag if frag else '')


def blocks(text):
    """Blank-line separated blocks. A fenced code block stays whole even when it holds blank lines."""
    out, cur, fence = [], [], False
    for line in text.split('\n'):
        if line.startswith('```'):
            fence = not fence
        if not line.strip() and not fence:
            if cur: out.append('\n'.join(cur)); cur = []
        else:
            cur.append(line)
    if cur: out.append('\n'.join(cur))
    return out


is_anchor_block = lambda b: all(l.startswith('<a id=') and 'data-moved-to' not in l for l in b.split('\n'))


def restore(new, old, page):
    # 1. link targets: /ko prefix, and a #fragment mapped to the KO page's id for the same heading
    # Pairs the page itself already had (EN at HEAD with KO at HEAD, same order) win over the heading lookup.
    en_head = subprocess.run(['git', 'show', f'HEAD:docs/{page}.md'], cwd=ROOT, capture_output=True, text=True).stdout
    known = {}
    el, kl = LINK.findall(en_head), LINK.findall(old)
    if len(el) == len(kl):
        known = {e: k for e, k in zip(el, kl) if re.sub(r'^/ko', '', k.split('#')[0]) == e.split('#')[0]}
    en_of = lambda t: re.sub(r'^/ko(?=/)', '', t)   # Codex was told to add /ko; look up by the EN form
    new = LINK.sub(lambda m: f']({known.get(en_of(m.group(1))) or ko_link(en_of(m.group(1)), page)})', new)
    # Bold ending in punctuation right before Hangul never closes (docsKoBold); write it as <strong>.
    new = re.sub(r'\*\*([^*\n]*?[^\w\s*])\*\*(?=[가-힣])', r'<strong>\1</strong>', new)
    if not old:
        # A new page: nothing to restore from. Keep the translation's own <a id>s (checked against EN in apply),
        # and give each heading the EN id, so `#setup` links still land once `## Setup` reads `## 설정`.
        en_ids = heading_ids((DOCS / f'{page}.md').read_text())
        idx, lines = heading_lines(new), new.split('\n')
        assert len(idx) == len(en_ids), f'{page}: {len(idx)} headings translated vs {len(en_ids)} in EN'
        for i, eid in zip(idx, en_ids):
            if '{#' not in lines[i]:
                new = with_id(new, i, eid)
        return re.sub(r'\n{3,}', '\n\n', new)
    # 2. <a id> blocks, put back before the same content block they preceded in KO
    ob, nb = blocks(old), [b for b in blocks(new) if not is_anchor_block(b)]
    before, k = {}, 0
    for b in ob:
        if is_anchor_block(b): before.setdefault(k, []).append(b)
        else: k += 1
    assert len(nb) == k or not before, f'{page}: {len(nb)} blocks translated vs {k} in KO, and KO has <a id> blocks to place'
    out = []
    for i, b in enumerate(nb):
        out += before.get(i, []) + [b]
    out += before.get(len(nb), [])
    new = '\n\n'.join(out) + '\n'
    # 3. The hidden moved-anchors block at the end (comment + <div class="moved-anchors" hidden>): kept from KO.
    mark = re.compile(r'^<!--[^\n]*\n(?:[^\n]*\n)*?<div class="moved-anchors" hidden>', re.M)
    mo, mn = mark.search(old), mark.search(new)
    if mo:
        new = (new[:mn.start()] if mn else new.rstrip('\n') + '\n\n') + old[mo.start():]
    # 4. a KO heading with no explicit id was reached by its Korean slug; pin that slug when the text changed.
    #    Headings are matched through the EN page: current EN heading i -> same id in EN at HEAD -> KO at HEAD.
    git = lambda rel: subprocess.run(['git', 'show', f'HEAD:docs/{rel}'], cwd=ROOT, capture_output=True, text=True).stdout
    en_now = heading_ids((DOCS / f'{page}.md').read_text())
    en_old = heading_ids(git(f'{page}.md'))
    old_lines = old.split('\n')
    ko_old = [old_lines[i] for i in heading_lines(old)]
    idx, lines = heading_lines(new), new.split('\n')
    assert len(idx) == len(en_now), f'{page}: {len(idx)} headings translated vs {len(en_now)} in EN'
    assert len(en_old) == len(ko_old), f'{page}: EN and KO at HEAD have different heading counts'
    # An explicit KO id (`{#설정}`, kept where the EN heading has none) is restored as written; a KO heading
    # without one gets its old slug pinned when the wording changed. A translated heading that carries the
    # EN `{#id}` already matches (EN and KO explicit ids are the same, docsLocaleParity).
    for i, eid in zip(idx, en_now):
        n = lines[i]
        if '{#' in n or eid not in en_old:
            continue
        o = ko_old[en_old.index(eid)]
        explicit = re.search(r'\{#([^}]+)\}\s*$', o)
        if explicit:
            new = with_id(new, i, explicit.group(1))
        elif o != n:
            new = with_id(new, i, slug(o))
    return re.sub(r'\n{3,}', '\n\n', new)


def slug(heading):
    """VitePress's default slug for a heading line (markdown-it-anchor with VitePress's slugify)."""
    text = re.sub(r'^#+ ', '', heading)
    text = re.sub(r'[\u0300-\u036F]', '', text)
    text = re.sub(r'[\u0000-\u001f]', '', text)
    text = re.sub(r'[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"\'“”‘’<>,.?/]+', '-', text)
    text = re.sub(r'-{2,}', '-', text).strip('-')
    text = re.sub(r'^(\d)', r'_\1', text)
    return text.lower()


def apply(path):
    out = pathlib.Path(path).read_text()
    for chunk in re.split(r'^===== ko/', out, flags=re.M)[1:]:
        name, text = chunk.split(' =====\n', 1)
        page = name.removesuffix('.md')
        target = DOCS / 'ko' / f'{page}.md'
        # A new page has no KO at HEAD: nothing to restore from, so the translation is written as is.
        shown = subprocess.run(['git', 'show', f'HEAD:docs/ko/{page}.md'], cwd=ROOT, capture_output=True, text=True)
        orig = shown.stdout if shown.returncode == 0 else ''
        fixed = restore(text.strip() + '\n', orig, page)
        # Every <a id> survives: from KO at HEAD for an existing page, from the EN source for a new one.
        want = orig or (DOCS / f'{page}.md').read_text()
        assert sorted(re.findall(r'<a id="[^"]+"', fixed)) == sorted(re.findall(r'<a id="[^"]+"', want)), f'{page}: anchors differ'
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(fixed)
        print('wrote', target.relative_to(ROOT))


if __name__ == '__main__':
    cmd, *args = sys.argv[1:] or ['']
    if cmd == 'brief' and len(args) >= 2:
        brief(args[0], args[1:])
    elif cmd == 'apply' and len(args) == 1:
        apply(args[0])
    else:
        sys.exit(__doc__)
