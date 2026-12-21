# 用 LunaPost API 发布 Minecraft Mod

## 用账号密钥创建项目

在账号设置中勾选「创建新项目」和「自动授权此密钥创建的新项目」，再按需勾选「编辑项目与版本」「上传文件并发布 Mod」。已有项目可以留空。通过 API 配置时可用 `{"name":"CI","scopes":["project:create","project:auto-grant","project:write","release:write"],"projectSlugs":[]}`。

用该密钥调用 `POST /api/v1/admin/projects`，返回 201 且 `granted: true` 时即可继续操作新项目。自动授权只适用于该密钥今后创建的项目。公开 Maven 仍需管理员绑定坐标。


本文按 apps/api/src/app.ts 实际路由编写。以下示例在一个 PowerShell 7 会话中运行，目标为生产站点。只想发布公开 Maven 库请看[公开 Maven 发布](publish-public-maven.md)。

## 1. 取得项目发布令牌

先在站内创建或选取已托管的数据库项目，记下 slug。静态 Catalog 项目必须通过 GitHub Catalog 发布。由项目所有者或管理员创建项目令牌，发布时仍会检查签发人权限。账号设置中的 read Key 不能发布。

同时发布公开 Maven 时请先按[公开仓库发布](publish-public-maven.md)绑定坐标并创建双权限令牌。已有 release:write 项目发布令牌直接跳至第 2 节。以下代码适合在本地用邮箱密码登录一次，签发只有 release:write 权限的令牌。有 project:write 管理 Key 时可直接用它设置 $admin 的 Bearer 值，跳过登录。

```powershell
$ErrorActionPreference = 'Stop'
$api = 'https://lunapost.sirrus.cc/api/v1'
$slug = 'my-mod'
$login = Invoke-RestMethod -Method Post -Uri "$api/auth/login" -ContentType 'application/json' -Body (@{
    email = Read-Host '邮箱'
    password = Read-Host '密码' -MaskInput
} | ConvertTo-Json)
$admin = @{ Authorization = "Bearer $($login.accessToken)" }
$issued = Invoke-RestMethod -Method Post -Uri "$api/projects/$slug/publish-tokens" -Headers $admin -ContentType 'application/json' -Body (@{
    name = 'mod-release-ci'
    scopes = @('release:write')
} | ConvertTo-Json)
$env:LUNAPOST_PUBLISH_TOKEN = $issued.token
$issued.tokenInfo
```

令牌原文仅创建时返回，上面已将它保存在当前终端环境中。需要在 GitHub Actions 使用时，先核对目标仓库，再运行以下命令设置或更新 Secret。不要在 CI 保存个人密码或管理 Key。

```powershell
$env:LUNAPOST_PUBLISH_TOKEN | gh secret set LUNAPOST_PUBLISH_TOKEN --repo OWNER/REPO
```

使用管理凭据访问 `GET /api/v1/projects/{slug}/publish-tokens` 列出摘要，`DELETE /api/v1/projects/{slug}/publish-tokens/{id}` 撤销。为每个项目单独签发。

## 2. 准备文件

替换 slug、版本、加载器、游戏版本和 JAR 路径。versionId 要稳定且唯一，version 是页面展示的版本号。

```powershell
$ErrorActionPreference = 'Stop'
$api = 'https://lunapost.sirrus.cc/api/v1'
$slug = 'my-mod'
$version = '1.2.3'
$loader = 'forge'
$mc = '1.12.2'
$versionId = "$slug-$loader-$mc-$version"
$jar = Get-Item -LiteralPath ".\build\libs\my-mod-$version.jar"
if (!$env:LUNAPOST_PUBLISH_TOKEN) {
    $env:LUNAPOST_PUBLISH_TOKEN = Read-Host '项目发布令牌' -MaskInput
}
$headers = @{ Authorization = "Bearer $env:LUNAPOST_PUBLISH_TOKEN" }
function Send-LunaPostJson($url, $data) {
    Invoke-RestMethod -Method Post -Uri $url -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ($data | ConvertTo-Json -Depth 15)
}
$file = @{
    id = "$versionId-main"
    name = $jar.Name
    size = $jar.Length
    primary = $true
    fileType = 'mod'
    sha1 = (Get-FileHash $jar.FullName -Algorithm SHA1).Hash.ToLowerInvariant()
    sha512 = (Get-FileHash $jar.FullName -Algorithm SHA512).Hash.ToLowerInvariant()
    sources = @()
}
```

## 3. 选择来源

只有本地 JAR 时执行 A。已有公开 GitHub Release 时执行 B，使用与 GitHub 完全一致的本地成品计算哈希。想同时保留两个来源就依次执行 A 和 B。优先级决定选源顺序，不能保证下载失败自动切换。

### A. LunaPost 托管

每个文件单独申请会话，必须传 `?project=`。单文件最大声明大小 512 MiB，按一小时内完成安排。超过 100 MiB 且存储支持分片时，按返回的 partSize 分片，通常为 8 MiB。

```powershell
$upload = Send-LunaPostJson "$api/publish/uploads?project=$slug" @{
    filename = $jar.Name
    size = $jar.Length
    sha256 = (Get-FileHash $jar.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    contentType = 'application/java-archive'
}
$uri = "$api/publish/uploads/$($upload.uploadId)"
if ($upload.uploadUrl -ne $uri) { throw '请确认上传地址与站点配置' }
if (!$upload.partSize) {
    $done = Invoke-RestMethod -Method Put -Uri $uri -Headers $headers -ContentType 'application/octet-stream' -InFile $jar.FullName
} else {
    $stream = $jar.OpenRead()
    $parts = @()
    try {
        $number = 1
        while ($stream.Position -lt $stream.Length) {
            $length = [int][Math]::Min([long]$upload.partSize, ($stream.Length - $stream.Position))
            $buf = [byte[]]::new($length)
            $offset = 0
            while ($offset -lt $length) {
                $n = $stream.Read($buf, $offset, $length - $offset)
                if (!$n) { throw '文件提前结束' }
                $offset += $n
            }
            $part = Invoke-RestMethod -Method Put -Uri "$uri/parts/$number" -Headers $headers -ContentType 'application/octet-stream' -Body $buf
            $parts += @{ partNumber = $number; etag = $part.etag }
            $number++
        }
    } finally { $stream.Dispose() }
    $done = Send-LunaPostJson "$uri/complete" @{ parts = $parts }
}
if ($done.status -ne 'complete') { throw '上传未完成' }
$file.uploadId = $upload.uploadId
$file.filename = $jar.Name
```

单次 PUT 核对长度，未实现服务端 SHA-256 比对。完成后还需要提交版本。

### B. 复用 GitHub Release

先上传 GitHub Release 资产。替换仓库、tag 和实际资产名称，确认匿名访问可下载。不要使用带令牌或即将过期的地址。

```powershell
$repository = 'OWNER/REPO'
$tag = "v$version"
$asset = [Uri]::EscapeDataString($jar.Name)
$file.sources = @(@{
    id = 'github-release'
    kind = 'github_release'
    region = 'GLOBAL'
    priority = 100
    url = "https://github.com/$repository/releases/download/$tag/$asset"
})
```

服务端检查 github_release 来源域名，需要完整的 sources[].url。仅填写 repository、tag、asset 不会自动查找文件。

## 4. 提交正式版本

多文件时，每个文件都要有独立 id 和下载源或 uploadId，放入同一个 files 数组。只标记一个主文件，源码包可用 source-jar。替换示例更新日志，有依赖时按[依赖文档](dependencies.md)填写。执行下面代码会实际发布。

```powershell
if (!$file.uploadId -and !$file.sources.Count) { throw '缺少下载来源' }
$payload = @{
    replace = $false
    version = @{
        id = $versionId
        version = $version
        type = 'release'
        status = 'listed'
        gameVersions = @($mc)
        loaders = @($loader)
        publishedAt = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
        changelog = '修复启动兼容性问题'
        dependencies = @()
        files = @($file)
    }
}
$result = Send-LunaPostJson "$api/projects/$slug/publish" $payload
$result | Select-Object releaseId, project, versionId, status
if (!$result.version.files[0].sources.Count) { throw '已提交但缺少下载源，请检查会话和项目绑定' }
```

type 可选 release、beta、alpha。新建成功返回 HTTP 201。pending_review 表示版本仍待审核。published 表示已写入。要出现在[站内 Maven](https://lunapost.sirrus.cc/maven?repo=lunapost)，项目须 approved、版本 listed、文件 approved 并有可用下载源。示例通常生成 `cc.sirrus.lunapost:my-mod:1.2.3`。这不会自动写入公开 Maven。

## 5. 验收与重试

以下验收示例使用 Windows 的 curl.exe，Linux 上换成 curl。公开后匿名查询并比对主文件，发布令牌不随下载跳转发送。

```powershell
$project = Invoke-RestMethod "$api/projects/$slug"
$released = $project.versions | Where-Object { $_.id -eq $versionId -and $_.status -eq 'listed' }
$primary = $released.files | Where-Object primary | Select-Object -First 1
if (!$primary) { throw '未找到公开主文件，请检查审核和上架状态' }
$out = New-TemporaryFile
curl.exe -fsSL "$api/files/$([Uri]::EscapeDataString($primary.id))/download" -o $out.FullName
if ($LASTEXITCODE -ne 0) { throw '下载失败' }
if ((Get-FileHash $out.FullName).Hash -ne (Get-FileHash $jar.FullName).Hash) { throw 'SHA-256 不一致' }
```

| 返回结果 | 处理 |
| --- | --- |
| 401 / 403 | 检查项目令牌、release:write、slug 和签发人权限 |
| 400 INVALID_VERSION / INVALID_DEPENDENCIES | 检查 error.details、数组、文件字段、依赖和 JSON 深度 |
| 404 UPLOAD_EXPIRED | 确认是否已完成，过期后重新申请 |
| 409 STATIC_PROJECT | 走 GitHub Catalog，或先迁移为数据库项目 |
| 409 VERSION_EXISTS | 先查同 ID 版本和哈希，不要直接开启 replace |
| 422 SIZE_MISMATCH | 确认上传了原始二进制，申请会话后没有重编译 |
| 503 STORAGE_UNAVAILABLE | 检查站内存储，或改用公开 GitHub Release |

同项目串行提交。服务端按 version.id 检查重复，未实现 Idempotency-Key 去重。网络超时先查看项目后台和待审核记录。`replace = $true` 会替换整个同 ID 版本，通常应改发新版本。

## 6. GitHub Actions

将第 2 节、选定的第 3 节和第 4 节连续保存为 Mod 仓库的 `scripts/release-luna.ps1`。版本和文件路径应使用实际构建输出，CI 环境缺少令牌时直接 throw。仅在可信发布 job 中、构建完成后执行。采用 B 时需先完成 GitHub Release 上传。

```yaml
- name: Publish Mod to LunaPost
  if: startsWith(github.ref, 'refs/tags/')
  shell: pwsh
  env:
    LUNAPOST_PUBLISH_TOKEN: ${{ secrets.LUNAPOST_PUBLISH_TOKEN }}
  run: ./scripts/release-luna.ps1
```
