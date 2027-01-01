# Requires PowerShell 7.4+. Explicit, content-pinned maintainer refresh only.
$ErrorActionPreference='Stop'
$api='https://api.github.com/repos/Zie619/n8n-workflows'
$cur='94007c1445d9258a7da116646b79473e7c7c3282'
$h=@{'User-Agent'='RestArtToolSet-public-research';'Accept'='application/vnd.github+json'}
$collection=[Collections.Generic.List[object]]::new()
foreach($pin in @($cur,'c4885eee92ef14af8e29e78d3ec9bc7bf3c3bfad')){
    $listing=Invoke-RestMethod "$api/git/trees/$($pin)?recursive=1" -Headers $h -TimeoutSec 25
    if($listing.truncated -or !$listing.tree){throw 'Incomplete Git tree'}
    $rows=[Collections.Generic.Dictionary[string,object]]::new([StringComparer]::Ordinal)
    foreach($f in $listing.tree){
        if($f.path -cmatch '^workflows/.+\.json$' -and $f.type -eq 'blob' -and ($cur -eq $pin -or $now.Contains($f.path))){
            $rows.Add($f.path,$f)
        }
    }
    if($cur -eq $pin){$now=[Collections.Generic.HashSet[string]]::new([string[]]$rows.Keys)}
    $http=[Net.Http.HttpClient]::new()
    try{
        $http.MaxResponseContentBufferSize=72MB
        $http.Timeout=[TimeSpan]::FromSeconds(60)
        $http.DefaultRequestHeaders.UserAgent.ParseAdd('RestArtToolSet-public-research')
        $raw=$http.GetByteArrayAsync("https://codeload.github.com/Zie619/n8n-workflows/zip/$pin").GetAwaiter().GetResult()
    }finally{$http.Dispose()}
    $ms=[IO.MemoryStream]::new($raw,$false)
    $zip=[IO.Compression.ZipArchive]::new($ms,[IO.Compression.ZipArchiveMode]::Read)
    try{
        foreach($e in $zip.Entries){
            $key=$e.FullName.Substring($e.FullName.IndexOf('/')+1)
            if(!$rows.ContainsKey($key)){continue}
            if($e.Length -gt 400000 -or $rows[$key].size -ne $e.Length){throw 'Unexpected member'}
            $s=$e.Open()
            $buf=[byte[]]::new($e.Length)
            try{$s.ReadExactly($buf,0,$buf.Length)}finally{$s.Dispose()}
            $sha=[Security.Cryptography.IncrementalHash]::CreateHash([Security.Cryptography.HashAlgorithmName]::SHA1)
            try{
                $sha.AppendData([Text.Encoding]::ASCII.GetBytes("blob $($e.Length)`0"))
                $sha.AppendData($buf)
                if([Convert]::ToHexString($sha.GetHashAndReset()) -ne $rows[$key].sha){throw 'Content mismatch'}
            }finally{$sha.Dispose()}
            $name=if($cur -eq $pin){"live-$key"}else{"prior$key"}
            $collection.Add(@($name,[Text.Encoding]::UTF8.GetString($buf)))
            $null=$rows.Remove($key)
        }
    }finally{$zip.Dispose();$ms.Dispose()}
    if($rows.Count){throw 'Missing member'}
}
$OutputEncoding=[Text.UTF8Encoding]::new($false)
$collection|ConvertTo-Json -AsArray -Compress -Depth 5|& node (Join-Path $PSScriptRoot 'extract-n8n-workflows.mjs')
if($LASTEXITCODE){throw 'Extraction failed'}
