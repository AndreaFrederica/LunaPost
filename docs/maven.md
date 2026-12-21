# LunaPost Maven 使用手册

在 [Maven 页面](https://lunapost.sirrus.cc/maven) 浏览公开仓库。开发者、管理员登录后，同一页还显示[站内发布](https://lunapost.sirrus.cc/maven?repo=lunapost)。用「项目与版本」搜索主文件并复制 Gradle 依赖，用「目录浏览」查找附加文件、复制坐标或预览 POM。分享网页链接不会授予权限。

| 用途 | 仓库根地址 | 权限 |
| --- | --- | --- |
| 公开镜像，例如 ModularUI | `https://lunapost.sirrus.cc/api/maven/releases/` | 匿名读取 |
| 站内发布，组名 `cc.sirrus.lunapost` | `https://lunapost.sirrus.cc/api/maven/lunapost/` | 网页使用开发者或管理员登录状态，构建使用对应账号的 read API Key |

## 1. 准备开发者凭据

只用公开仓库可以跳过本节，删除下面配置中的站内仓库和对应依赖。

1. 进入[账号设置](https://lunapost.sirrus.cc/account)，找到 API Key，创建只读密钥，建议每台机器和每个 CI 单独命名。
2. 保存创建时显示的值。将其作为环境变量 `LUNAPOST_TOKEN` 提供给构建进程。不要写入仓库、URL、截图或构建日志。项目发布令牌不能用于 Maven 下载。
3. PowerShell 7 可在当前终端执行以下命令，然后从同一终端启动构建。IDE 需要继承该环境变量。

```powershell
$env:LUNAPOST_TOKEN = Read-Host 'LunaPost API Key' -MaskInput
```

GitHub Actions 中把密钥保存为仓库 Actions secret，再仅为可信的构建步骤注入。

```yaml
- name: Build
  env:
    LUNAPOST_TOKEN: ${{ secrets.LUNAPOST_TOKEN }}
  run: ./gradlew build
```

如密钥泄露，在账号设置撤销并更换。撤销不会删除本地已缓存的文件。

## 2. Gradle

在 build.gradle 或 build.gradle.kts 的现有配置中合并以下内容。保留项目原有仓库。如果项目统一管理仓库，把两个 maven 块放进 settings.gradle(.kts) 的 dependencyResolutionManagement.repositories 中，dependencies 仍放在模块构建文件。按需选用示例依赖。

```kotlin
repositories {
    maven {
        url = uri("https://lunapost.sirrus.cc/api/maven/releases/")
        content { includeModule("io.github.andreafrederica", "modularui") }
    }
    maven {
        url = uri("https://lunapost.sirrus.cc/api/maven/lunapost/")
        credentials {
            username = "lunapost"
            password = System.getenv("LUNAPOST_TOKEN")
        }
        content { includeGroup("cc.sirrus.lunapost") }
    }
}
dependencies {
    implementation("io.github.andreafrederica:modularui:3.2.0-nfr.2")
    implementation("cc.sirrus.lunapost:actinium:alpha-0.0.12")
}
```

示例将公开仓库限定为 ModularUI。镜像其他模块时应相应扩展过滤条件。若同一坐标也在 Central，Gradle 可能使用先声明的仓库。Minecraft 项目按自己的加载器和映射要求选择 implementation、compileOnly、runtimeOnly 或插件提供的配置。加入依赖不会自动把模组打包进最终 JAR。

## 3. Apache Maven

在用户目录的 `.m2/settings.xml` 内合并 server，id 要与 pom.xml 完全一致。已有 settings 或 servers 时只追加子节点。

```xml
<settings>
  <servers>
    <server>
      <id>lunapost-site</id>
      <username>lunapost</username>
      <password>${env.LUNAPOST_TOKEN}</password>
    </server>
  </servers>
</settings>
```

在 pom.xml 的 project 下合并以下节点。

```xml
<repositories>
  <repository>
    <id>lunapost-public</id>
    <url>https://lunapost.sirrus.cc/api/maven/releases/</url>
  </repository>
  <repository>
    <id>lunapost-site</id>
    <url>https://lunapost.sirrus.cc/api/maven/lunapost/</url>
  </repository>
</repositories>
<dependencies>
  <dependency>
    <groupId>io.github.andreafrederica</groupId>
    <artifactId>modularui</artifactId>
    <version>3.2.0-nfr.2</version>
  </dependency>
  <dependency>
    <groupId>cc.sirrus.lunapost</groupId>
    <artifactId>actinium</artifactId>
    <version>alpha-0.0.12</version>
  </dependency>
</dependencies>
```

## 4. 坐标与文件

站内项目使用项目 slug 作为 artifactId，优先取标记为 primary 的已审核文件，否则使用首个可用文件。附加文件有独立 classifier。特殊字符和重复版本可能触发编码，以页面复制的值为准，保留大小写、v 前缀和加号。以下是实际目录中的例子，按需选用。

| 文件 | Gradle 坐标 |
| --- | --- |
| NeoFontRender 完整版 | `cc.sirrus.lunapost:neo-font-render:0.7.4` |
| Revo UI | `cc.sirrus.lunapost:revo-ui:0.8.4` |
| Actinium 精简版 | `cc.sirrus.lunapost:actinium:alpha-0.0.12:file-actinium-alpha-0.0.12-thin` |
| LunaLauncher Windows ZIP | `cc.sirrus.lunapost:luna-launcher:v11.0.2.24@zip` |

Maven XML 将第四段放进 classifier，将 @zip 转为 type=zip。安装包应当作为文件下载，避免加入 Java 类路径。站内自动生成的 POM 仅声明坐标和包装类型，其他运行依赖需自行配置。公开镜像保留原始 POM。

## 5. 发布

详细步骤见[发布公开 Maven](publish-public-maven.md)和[通过 LunaPost API 发布 Mod](publish-mod.md)。

**站内发布** 在托管项目中正常发布版本，选择主文件并提供有效 HTTPS 文件源。项目审核通过、版本为 listed、文件审核通过后会自动进入索引。支持已有版本、正式版、Beta 和 Alpha。无需重复上传到 R2。CI 发布见 [GitHub Actions 发布 API](publish-mod.md)，使用独立的 release:write 发布令牌。下载会跳转至文件源，原本公开的文件源仍可直接访问。不要将认证头转发给其他域名。

**公开仓库** 由管理员将 groupId 和 artifactId 绑定到 LunaPost 项目。使用含 `maven:publish` 的项目令牌通过 Gradle 的 maven-publish 发布，操作见[公开仓库发布](publish-public-maven.md)。开发者 Maven 地址仅用于读取。

## 6. 查询与排错

PowerShell 查询站内坐标、原文件名和相对路径。不要将密钥直接拼入命令或 URL。

```powershell
$headers = @{ Authorization = "Bearer $env:LUNAPOST_TOKEN" }
Invoke-RestMethod -Uri 'https://lunapost.sirrus.cc/api/maven/lunapost/index.json' -Headers $headers |
  ForEach-Object { $_ } | Format-Table coordinate, filename
```

- 401 通常表示密钥缺失、错误或被撤销。确认运行构建的进程拿到了变量，Basic 用户名固定为 lunapost。
- 403 检查当前账号角色以及账号 API Key 的 read 权限。
- 404 检查仓库、坐标、大小写、扩展名和版本可见性。构建地址不要填网页或 index.json。
- 302 表示已跳转到原始下载源。如果随后失败，检查构建机能否访问 GitHub 或对应 CDN。
- 503 检查站内文件是否有 HTTPS 来源，公开镜像检查 R2 服务。
- 更新后仍找不到依赖，可按实际项目执行 `./gradlew --refresh-dependencies build` 或 `mvn -U dependency:resolve`。Windows 使用 `.\gradlew.bat`。建议固定版本，不依赖动态版本。
