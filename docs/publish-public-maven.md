# 用 LunaPost Token 发布到公开 Maven

推荐使用项目令牌和 Gradle 原生 maven-publish。公开仓库匿名可读。发布到这里不会创建 Mod 项目版本，要同时在网站上架请接着使用 [Mod 发布 API](publish-mod.md)。开发者获取站内 Maven 依赖使用独立的账号 read Key，详见[下载手册](maven.md)。

## 网页配置与旧密钥升级

1. 站点管理员打开「托管项目 → 编辑项目 → 令牌与 Maven」，绑定准确的 Group ID 和 Artifact ID。
2. 使用已有项目令牌时，在同一页面点击「编辑」。使用账号 API 密钥时，前往[账号设置](https://lunapost.sirrus.cc/account)，按名称、创建时间和 ID 选择有效密钥，点击「编辑」。
3. 勾选「发布到公开 Maven」。账号密钥可多选你有管理权限的项目，所选发布权限对每个项目生效。项目令牌仅限当前项目。通过账号 API 创建或编辑时，用 `"projectSlugs": ["mod-a", "mod-b"]` 提交完整列表，旧版单项目字段 `projectSlug` 仍可单独使用。需要同时发布 Mod 时保留「上传文件并发布 Mod」，需要读取开发者仓库时保留账号密钥的 read 权限。
4. 保存后原值继续有效，不需要替换 GitHub Secret。确认只有可信构建持有该密钥。若同一密钥已分发给启动器用户，另建独立的发布令牌。撤销无法恢复。

网页完成授权和令牌设置后，直接跳到第三步。以下前两步是 API 操作方式。

## 第一步：站点管理员绑定坐标

在 LunaPost 中先创建或选择项目。以下示例使用 PowerShell 7，需要把 my-mod、com.example、my-library 换成自己的项目 slug、groupId 和 artifactId。一个坐标只能归属一个项目。一个项目可以绑定多个坐标。不要把项目展示名当成 slug。

```powershell
$ErrorActionPreference = 'Stop'
$api = 'https://lunapost.sirrus.cc/api/v1'
$slug = 'my-mod'
$group = 'com.example'
$artifact = 'my-library'
function Get-LunaPostLogin {
    $login = Invoke-RestMethod -Method Post -Uri "$api/auth/login" -ContentType 'application/json' -Body (@{
        email = Read-Host 'LunaPost 邮箱'
        password = Read-Host '密码' -MaskInput
    } | ConvertTo-Json)
    return @{ Authorization = "Bearer $($login.accessToken)" }
}
$admin = Get-LunaPostLogin
Invoke-RestMethod -Method Put -Uri "$api/admin/maven/bindings" -Headers $admin -ContentType 'application/json' -Body (@{
    projectSlug = $slug
    group = $group
    artifact = $artifact
} | ConvertTo-Json)
```

仅站点 admin 或 root 的登录凭据可授权。撤销时向同一个接口提交相同 group、artifact 和 `projectSlug = $null`，已有文件继续公开。更换项目要先撤销旧绑定。授权不需要向项目成员分发 R2 密钥。

## 第二步：为项目签发令牌

在本机执行，沿用第一步的变量和登录函数。由项目 owner、项目管理员或站点管理员登录签发。管理员本人继续时可用 `$manager = $admin`。只发 Maven 时只保留 maven:publish，一份令牌同时发布 Mod 时再加 release:write。旧令牌不会自动获得新权限。

```powershell
$manager = Get-LunaPostLogin
$issued = Invoke-RestMethod -Method Post -Uri "$api/projects/$slug/publish-tokens" -Headers $manager -ContentType 'application/json' -Body (@{
    name = 'gradle-release'
    scopes = @('maven:publish', 'release:write')
} | ConvertTo-Json)
$issued.tokenInfo
$env:LUNAPOST_PUBLISH_TOKEN = $issued.token
```

令牌原文仅创建时返回。上面将它放在当前会话中，不打印。若已有合适的项目令牌，可改用 `$env:LUNAPOST_PUBLISH_TOKEN = Read-Host '发布令牌' -MaskInput`。撤销时使用签发账号的管理凭据调用 `DELETE /api/v1/projects/{slug}/publish-tokens/{id}`。若签发人不再具有项目管理或编辑权限，后续写入将被拒绝。

## 第三步：配置 Gradle

在库项目 build.gradle 中合并以下配置。已有 publication 的工程只需添加 repositories 里的 maven 块。普通 Java 库在尚无 publication 时可以照下例创建，Minecraft 工程要使用项目本身正确的重映射产物。实际坐标以 publication 生成的 POM 为准。

```groovy
plugins {
    id 'java-library'
    id 'maven-publish'
}

group = 'com.example'
version = '1.2.3'

publishing {
    publications {
        library(MavenPublication) {
            artifactId = 'my-library'
            from components.java
        }
    }
    repositories {
        maven {
            name = 'LunaPost'
            url = uri('https://lunapost.sirrus.cc/api/maven/releases/')
            credentials {
                username = 'lunapost'
                password = System.getenv('LUNAPOST_PUBLISH_TOKEN')
            }
        }
    }
}
```

Windows 在设置过环境变量的同一终端执行 `.\gradlew.bat publishAllPublicationsToLunaPostRepository`。Linux 使用 `./gradlew publishAllPublicationsToLunaPostRepository`。此任务会发布该模块内所有 publication。只发示例中的 library 可执行 `./gradlew publishLibraryPublicationToLunaPostRepository`。同一坐标的任务请串行执行。

## 第四步：GitHub Actions

把签发的令牌保存为目标仓库的 Actions Secret。下面的命令会设置或更新 Secret，先换成正确的仓库。不要提交令牌到 Git。

```powershell
$env:LUNAPOST_PUBLISH_TOKEN | gh secret set LUNAPOST_PUBLISH_TOKEN --repo OWNER/REPO
```

把以下步骤放在可信的 tag 发布 job 中，前面应完成 checkout、JDK 和 Gradle 环境配置。构建配置中的版本需要与所发布的 tag 一致。Mod 的发布步骤也能引用同一个 Secret。

```yaml
- name: Publish to LunaPost Maven
  if: startsWith(github.ref, 'refs/tags/')
  env:
    LUNAPOST_PUBLISH_TOKEN: ${{ secrets.LUNAPOST_PUBLISH_TOKEN }}
  run: ./gradlew publishAllPublicationsToLunaPostRepository
```

## 查看发布结果和常见错误

在[公开仓库](https://lunapost.sirrus.cc/maven?repo=releases)搜索 artifact 或打开 `https://lunapost.sirrus.cc/api/maven/releases/com/example/my-library/maven-metadata.xml`。目录索引缓存约一分钟。下载无需认证，Gradle 依赖示例为 `implementation("com.example:my-library:1.2.3")`。

- 401 表示凭据缺失、无效或已撤销。已指定项目且授予发布权限的账号密钥也可用于此处。HTTP PUT 支持 Basic 用户名 lunapost、密码为项目令牌，也支持 Bearer 项目令牌。仅有 read 权限的账号密钥不可用于上传。
- 403 检查项目授权、签发人权限和 maven:publish。绑定以 groupId 加 artifactId 精确匹配，不允许通配。
- 404 检查路径、扩展名和版本。不支持 -SNAPSHOT。支持 jar、pom、module、aar、zip、签名和常见校验文件。
- 409 检查同名文件是否已有不同内容，或版本列表是否已变化。文件按路径只写一次，相同字节可重试。不同内容请升版。上传不是整批事务，中断后可能有部分文件可见。重试请保持原始字节。
- 411 / 413 需要 Content-Length，单文件上限 100 MiB，主 POM 和版本元数据上限 2 MiB。
- 422 检查 POM 顶层 groupId、artifactId、version、XML 和校验值。服务端按实际文件核对上传的 MD5、SHA-1、SHA-256 和 SHA-512。POM 创建后会更新版本索引，Gradle 随后可提交完整的 maven-metadata.xml。

---

## 备选：维护者通过 Wrangler 导入本地 Maven 目录

以下步骤独立于上面的 Token 流程，仅适用于已有 R2 写入权限的运维人员。常规 CI 不需要执行。

### 1. 准备环境

- 在 LunaPost 仓库根目录执行命令。需要 Python 3.11+、Node、pnpm、curl 和 Wrangler 的 Cloudflare R2 写权限。首次运行 `pnpm install --frozen-lockfile`。
- 默认桶 `lunapost-files`，对象前缀 `maven/releases/`，公开根地址 `https://lunapost.sirrus.cc/api/maven/releases/`。项目令牌只能通过 LunaPost API 写入，不能直接写桶。
- 本地可以使用已有 Wrangler 授权。未登录时在 LunaPost 根目录执行 `pnpm --dir apps/api exec wrangler login`，然后执行 `pnpm --dir apps/api exec wrangler whoami` 核对账号。CI 使用有目标桶写权限的 `CLOUDFLARE_API_TOKEN` 和对应的 `CLOUDFLARE_ACCOUNT_ID`。凭据只交给可信发布任务。

### 2. 生成本地 Maven 目录

以已有 maven-publish 配置的 Gradle 库为例，在**库项目**的 build.gradle 中给现有 publishing 增加临时发布目标。保留原有 publications，核对 groupId、artifactId、version、依赖和实际要发布的 JAR。

```groovy
publishing {
    repositories {
        maven {
            name = 'LunaStage'
            url = layout.buildDirectory.dir('luna-stage').get().asFile.toURI()
        }
    }
}
```

在库项目执行 `.\gradlew.bat publishAllPublicationsToLunaStageRepository`。多模块项目给任务加模块前缀。若项目已有本地 Maven 输出，可直接复用。单独的 build/libs 目录缺少 POM 和分组路径。没有 publication 时需先配置 maven-publish，例如普通 Java 库可用 `publishing { publications { library(MavenPublication) { from components.java } } }`。Mod 工程请确认选择了正确的重映射或发布产物。

以下用已公开的版本演示目录结构。发布新内容时替换为实际坐标，禁止用不同字节覆盖旧版本。

```text
build/luna-stage/
  io/github/andreafrederica/modularui/3.2.0-nfr.2/
    modularui-3.2.0-nfr.2.pom
    modularui-3.2.0-nfr.2.jar
    modularui-3.2.0-nfr.2-sources.jar
    modularui-3.2.0-nfr.2.jar.sha256
```

POM 顶层必须显式写出 groupId、artifactId、version。脚本要求固定版本，不接受 -SNAPSHOT。它匹配同名前缀的 jar、pom、module、aar、zip、分类文件、asc 签名和 md5、sha1、sha256、sha512 校验文件。其他文件会被忽略。脚本不会生成签名、校验文件或动态版本元数据，也不会强制要求主 JAR 存在。用干净的暂存目录，先检查里面有没有不该公开的文件。

### 3. 预演和正式发布

切回 **LunaPost 根目录**。PowerShell 示例里的目录指到 group 路径上一级。第一条 Python 命令只读本地文件，检查坐标、POM、已有校验文件并打印文件数和总字节数。它不会检查远端冲突。

```powershell
$stage = 'D:\Projects\my-library\build\luna-stage'
$gav = 'io.github.andreafrederica:modularui:3.2.0-nfr.2'
python scripts/publish-maven.py $stage $gav
```

核对预演结果，再执行真正的上传。

```powershell
python scripts/publish-maven.py $stage $gav --publish
if ($LASTEXITCODE -ne 0) { throw 'Maven 发布失败' }
```

脚本按 SHA-256 对比远端，同内容跳过，不同内容停止。先传其他文件，最后传 POM，逐个回读。上传非事务操作，同一坐标应串行发布。中断时保留原始暂存文件并用相同命令重试。若看到 `Refusing to replace`，先核对坐标和构建来源，不要删除线上文件。其他部署需同时匹配 `--bucket` 与 `--origin`。

### 4. 验收和接入

看到 `Verified` 加完整坐标后，在[公开目录](https://lunapost.sirrus.cc/maven?repo=releases)确认版本，索引可能缓存 60 秒。下载主 JAR 并与暂存目录比较。下面命令沿用上面的变量。

```powershell
$g, $a, $v = $gav.Split(':')
$rel = "$($g.Replace('.', '/'))/$a/$v/$a-$v.jar"
$out = New-TemporaryFile
curl.exe -fsS "https://lunapost.sirrus.cc/api/maven/releases/$rel" -o $out.FullName
if ($LASTEXITCODE -ne 0) { throw '读取失败' }
if ((Get-FileHash $out.FullName).Hash -ne (Get-FileHash (Join-Path $stage $rel)).Hash) { throw 'SHA-256 不一致' }
```

```groovy
repositories {
    maven { url = uri("https://lunapost.sirrus.cc/api/maven/releases/") }
}
dependencies {
    implementation("io.github.andreafrederica:modularui:3.2.0-nfr.2")
}
```

若其他仓库也有此坐标，测试时只为该模块使用 LunaPost，避免误把其他仓库的成功下载当成发布成功。更多配置见[使用手册](maven.md)。
