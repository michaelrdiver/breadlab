$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot 'index.html'
$html = [IO.File]::ReadAllText($path).Replace("`r`n", "`n")

function Replace-Once([string]$Old, [string]$New) {
    $Old = $Old.Replace("`r`n", "`n")
    $New = $New.Replace("`r`n", "`n")
    $first = $script:html.IndexOf($Old, [StringComparison]::Ordinal)
    $last = $script:html.LastIndexOf($Old, [StringComparison]::Ordinal)
    if ($first -lt 0 -or $first -ne $last) {
        throw "Expected exactly one baseline anchor: $Old"
    }
    $script:html = $script:html.Substring(0, $first) + $New +
        $script:html.Substring($first + $Old.Length)
}

if ($html -notmatch '\brel\s*=\s*["'']?manifest\b') {
    Replace-Once '  <script src="./supabase-config.js"></script>' @'
  <script src="./supabase-config.js"></script>
  <link rel="manifest" href="./bake.webmanifest">
'@
}

Replace-Once '  <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>' @'
  <script src="./bake-mode.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
'@

Replace-Once '      session = next;' @'
      session = next;
      BakeMode.sync();
'@

Replace-Once "      showEditor('recipe');" @'
      BakeMode.mountSteps(template);
      showEditor('recipe');
'@

Replace-Once "      const method = `$(`'method`').value.trim();" ''

Replace-Once "        if (!name || !method) throw new Error('Enter a recipe name and method.');" @'
        const steps = BakeMode.readSteps();
        const method = $('method').value.trim() || (steps.length ? BakeMode.AUTO_METHOD : '');
        if (!name || !method) throw new Error('Enter the recipe name and add steps or method notes.');
'@

Replace-Once '        ingredients[0].breadlab_yield = { loaves };' @'
        ingredients[0].breadlab_yield = { loaves };
        ingredients[0].breadlab_steps = { version: 1, steps };
'@

Replace-Once '      const items = revision.ingredients;' @'
      BakeMode.attach(recipe, revision, bakeList);
      const items = revision.ingredients;
'@

Replace-Once @'
        button(result, 'Log This Batch', event =>
          openBake(event.currentTarget, recipe, revision, bakeList, batch), true);
'@ @'
        button(result, 'Start Bake Mode', () => BakeMode.launch(recipe, revision, batch), true);
        button(result, 'Log This Batch', event =>
          openBake(event.currentTarget, recipe, revision, bakeList, batch), true);
'@

Replace-Once "          add(entry, 'p', revision.method, 'text');" @'
          if (revision.method !== BakeMode.AUTO_METHOD) add(entry, 'p', revision.method, 'text');
          BakeMode.showSteps(entry, revision);
'@

Replace-Once '      const { recipe, revision, list } = draft;' @'
      const { recipe, revision, list, batch } = draft;
'@

Replace-Once "        const saved = check(await db.from('bake_entries').insert(row).select(bakeColumns).single());" @'
        const saved = check(await db.from('bake_entries').insert(row).select(bakeColumns).single());
        BakeMode.logged(batch);
'@

$out = Join-Path $PSScriptRoot 'index.bake-mode.html'
[IO.File]::WriteAllText($out, $html, [Text.UTF8Encoding]::new($false))
Write-Host "Generated $out. Review it, then replace index.html with it."
