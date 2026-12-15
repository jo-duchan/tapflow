---
title: 외부 접속
description: "사무실 밖의 팀원이 터널을 거쳐 대시보드를 열 수 있도록 설정합니다. tailnet 멤버에게는 Tailscale을 사용하고 공개 URL에는 직접 운영하는 VPS를 거쳐 rathole을 사용합니다. 각 방식에서 트래픽을 읽을 수 있는 사람과 설정 방법을 안내합니다."
---

# 외부 접속

사무실 밖의 팀원은 터널을 거쳐 대시보드를 열 수 있으며 [MCP 서버](/ko/ai-agents/mcp-server)나 CI 러너 같은 도구도 같은 방법으로 릴레이에 접속할 수 있습니다. 릴레이 호스트가 바깥으로 먼저 연결하므로 사무실 네트워크에 포트 포워딩이나 고정 IP가 필요하지 않습니다. tapflow 에이전트는 터널을 거치지 말고 LAN으로 릴레이에 연결하세요([배포 방식 선택](/ko/operate/deployment)).

LAN의 다른 컴퓨터에서 접속할 때와 마찬가지로 터널로 접속하는 사람은 모두 로그인하고 도구는 토큰으로 인증합니다. Tailscale에서는 기본 TUN 모드이고([아래](#tailscale-recommended)) `tailscale serve`가 릴레이 자체 포트를 가리키지 않을 때만 이 규칙이 적용됩니다([HTTPS](/ko/operate/https#tailscale)).

트래픽이 어디에서 읽힐 수 있는지는 터널마다 다릅니다. Tailscale은 팀원의 컴퓨터와 릴레이 호스트 사이의 트래픽을 종단 간 암호화합니다. rathole을 사용하면 VPS의 Caddy가 HTTPS를 복호화합니다. tapflow가 만드는 구성에서 rathole은 트래픽을 암호화하지 않고 사무실로 전달하므로 VPS와 사무실 사이의 트래픽을 볼 수 있는 사람은 로그인 정보와 앱 화면을 포함한 내용을 읽을 수 있습니다. 이 구간에서 트래픽이 노출되면 안 된다면 Tailscale을 사용하세요.

| | Tailscale | VPS + rathole |
|---|---|---|
| **대시보드를 열 수 있는 사람** | tailnet 멤버 | URL을 가진 사람 누구나 열 수 있으며 이후 로그인합니다. |
| **필요한 것** | 릴레이 호스트와 각 팀원의 컴퓨터에 설치한 Tailscale | 직접 운영하는 VPS, macOS 또는 Linux x64(glibc 2.34 이상·OpenSSL 3)·arm64 릴레이 호스트, HTTPS에 쓸 도메인 또는 [sslip.io](https://sslip.io) |
| **비용** | Tailscale 요금제. 업무에 사용하려면 유료 요금제가 필요합니다([요금](https://tailscale.com/pricing)). | VPS 비용 |
| **HTTPS** | 선택. `tailscale serve` 사용 | VPS의 Caddy |

`tapflow init`에서 터널을 선택하면 `tapflow.config.json`에 `tunnel` 블록이 기록됩니다([tapflow 설정](/ko/operate/configure#_1-pick-a-tunnel)). `tapflow start`와 `tapflow relay start`는 시작할 때 이 블록을 읽어 터널을 시작하므로 블록을 추가하거나 변경한 뒤에는 실행 중인 릴레이를 다시 시작하세요. 터널을 시작하지 못하면 명령은 `Tunnel failed to start:`와 함께 원인을 출력하고 릴레이는 LAN에서 계속 실행됩니다. Docker 이미지는 터널을 시작하지 않습니다([Docker로 배포](/ko/operate/docker#tunnel-or-proxy)).

## Tailscale(권장) {#tailscale-recommended}

<a id="tailscale-권장"></a>

[Tailscale](https://tailscale.com)을 사용하면 컴퓨터를 tailnet이라는 사설 네트워크로 연결할 수 있습니다. 별도의 서버는 필요하지 않습니다.

```text
브라우저 (tailnet) ──[암호화]──► 릴레이 호스트 (tailnet)
                                        ↑
                                 기기를 실행하는 Mac (LAN)
```

1. 릴레이 호스트에 [Tailscale](https://tailscale.com/download)을 설치하고 로그인합니다. 접속이 필요한 팀원도 각자 Tailscale을 설치하고 같은 tailnet에 참여합니다.
2. `tapflow init`에서 Tailscale을 선택하지 않았다면 `tapflow.config.json`에 `tunnel` 블록을 추가합니다.

   ```json
   {
     "tunnel": {
       "provider": "tailscale"
     }
   }
   ```

3. `tapflow start`로 릴레이를 시작합니다. 릴레이 전용 호스트에서는 `tapflow relay start`를 사용합니다. 이미 실행 중이라면 릴레이를 다시 시작합니다.

::: warning tailscaled는 TUN 모드로 실행하세요
userspace 네트워킹 모드(`tailscaled --tun=userspace-networking`, 컨테이너에서 흔히 사용)에서는 tailnet의 누구나 로그인 없이 대시보드에 접속할 수 있습니다. 기본 TUN 모드를 사용하고 팀원에게 주소를 알려 주기 전에 모드를 확인하세요. `tapflow start`와 `tapflow relay start`는 userspace 네트워킹을 발견하면 경고합니다.
:::

팀원과 도구가 쓰는 주소는 다음과 같습니다.

- **주소.** 배너의 `Public :` 줄에 `http://<tailnet name>:4000` 형식으로 표시됩니다. 팀원은 이 주소를 열고 도구는 `ws://<tailnet name>:4000`을 사용합니다. 다른 주소를 표시하려면 `tunnel` 블록에 `publicUrl`을 설정하세요.
- **HTTPS를 사용하는 릴레이.** 릴레이에 `tls` 블록이 있으면 HTTPS 요청에만 응답하므로 tapflow는 tailnet 주소를 출력하지 않습니다. 대신 Tailscale로 HTTPS를 적용하세요([아래](#enable-https-for-the-smoother-stream-optional)).

### HTTPS로 더 부드러운 스트림 받기(선택) {#enable-https-for-the-smoother-stream-optional}

<a id="https로-더-부드러운-스트림-켜기-선택"></a>

기본 `http://` tailnet 주소로 접속한 팀원은 최대 1000 px의 스트림을 받고 브라우저는 이 스트림을 소프트웨어로 디코딩합니다. `tailscale serve`를 사용해 릴레이에 HTTPS를 적용하면 팀원은 네이티브 해상도로 스트림을 받으며 브라우저가 지원하는 경우 하드웨어로 디코딩합니다. 설정 단계는 [Tailscale로 접속](/ko/operate/https#tailscale)에서 안내합니다.

## VPS + rathole {#vps-rathole}

회사 밖의 협업자나 데모처럼 누구나 열 수 있는 공개 URL이 필요하거나 Tailscale을 사용할 수 없을 때 이 방식을 사용하세요. 브라우저는 팀이 운영하는 VPS에 접속하고 VPS는 터널로 사무실의 릴레이 호스트에 트래픽을 전달합니다.

```text
브라우저 → VPS (Caddy, HTTPS) → rathole → 릴레이 호스트 (사무실)
                                              ↑
                                       기기를 실행하는 Mac (LAN)
```

| 요구 사항 | 설명 |
|---|---|
| VPS | Caddy와 rathole 서버를 실행합니다. tapflow가 rathole 서버를 시작하려면 키를 사용한 SSH 접속이 필요합니다. |
| VPS를 가리키는 도메인 | Caddy 인증서에 사용할 `<VPS IP>.sslip.io`로 대신할 수 있습니다. |
| `TAPFLOW_TUNNEL_TOKEN` | 직접 정한 무작위 값을 시크릿으로 사용합니다. rathole 클라이언트와 서버가 모두 사용합니다. |
| macOS 또는 Linux x64(glibc 2.34 이상·OpenSSL 3)·arm64 릴레이 호스트 | Apple silicon Mac이라면 Rosetta 2를 설치하세요. tapflow는 Intel용 rathole 클라이언트를 실행합니다. Linux에서는 처음 실행할 때 클라이언트 바이너리의 압축을 풀 수 있도록 `unzip`이 필요합니다. Linux x64 클라이언트는 GNU 빌드이므로 glibc 2.34 이상과 OpenSSL 3(`libssl.so.3`, `libcrypto.so.3`)이 필요하며 Alpine 같은 musl 환경에서는 실행되지 않습니다. |

### 1. VPS에 HTTPS용 Caddy 설정 {#_1-set-up-caddy-for-https-on-the-vps}

<a id="_1-vps에-caddy-설치"></a>

Caddy는 VPS 도메인의 인증서를 발급받고 갱신하며 rathole 서버가 수신하는 포트 `4000`으로 요청을 전달합니다.

```sh
sudo apt install -y caddy
```

```caddyfile
# /etc/caddy/Caddyfile
your-vps.com {
    reverse_proxy localhost:4000
}
```

```sh
sudo systemctl reload caddy
```

도메인이 없다면 `your-vps.com` 대신 `<VPS IP>.sslip.io`를 사용하세요. 예를 들어 `1.2.3.4.sslip.io`를 사용할 수 있습니다.

VPS 방화벽에서 Caddy용 `443`과 아래 `serverAddr`의 포트(예제에서는 `2333`)를 여세요. `4000`은 닫아 두세요. 이 포트로 직접 연결하면 HTTPS를 거치지 않습니다.

### 2. 릴레이 호스트에서 tapflow 설정 {#_2-configure-tapflow-on-the-relay-mac}

<a id="_2-릴레이-mac에서-tapflow-설정"></a>

`tapflow init`에서 rathole을 선택했다면 `tunnel` 블록의 값을 확인하세요. 선택하지 않았다면 `tapflow.config.json`에 블록을 추가하세요.

```json
{
  "tunnel": {
    "provider": "rathole",
    "serverAddr": "your-vps.com:2333",
    "publicUrl": "https://your-vps.com",
    "ssh": {
      "host": "your-vps.com",
      "user": "ubuntu",
      "keyPath": "~/.ssh/id_ed25519"
    }
  }
}
```

| 키 | 의미 |
|---|---|
| `serverAddr` | rathole 클라이언트가 연결할 VPS 주소와 포트입니다. 포트는 직접 정합니다. |
| `publicUrl` | 팀원이 여는 주소입니다. tapflow는 `Public :` 줄에 이 주소를 출력합니다. |
| `ssh` | 선택. 설정하면 tapflow가 VPS에서 rathole 서버를 시작합니다. |

데이터 디렉터리의 `.env`에 터널 시크릿을 넣으세요. 기본 설치에서는 `~/.tapflow/data/.env`입니다.

```ini
TAPFLOW_TUNNEL_TOKEN=your-secret-token
```

`ssh`가 없으면 tapflow는 VPS에 로그인하지 않습니다. 다음 설정으로 VPS에서 rathole 서버를 직접 실행하세요. `[server]` 아래의 `bind_addr`는 VPS의 모든 인터페이스에서 `serverAddr`의 포트로 수신합니다. `token`에는 시크릿을 넣으세요.

```toml
[server]
bind_addr = "0.0.0.0:2333"

[server.services.tapflow-relay]
token = "your-secret-token"
bind_addr = "0.0.0.0:4000"
```

그런 다음 `tapflow start`로 릴레이를 시작하세요. 릴레이 전용 호스트에서는 `tapflow relay start`를 사용하세요. 이미 실행 중이라면 릴레이를 다시 시작하세요. 시크릿이 없으면 릴레이는 터널 없이 시작하고 경고를 출력합니다. 팀원은 `publicUrl` 주소를 열고 도구는 같은 호스트에 `wss://`를 사용합니다.

VPS와 릴레이 호스트에서는 다음과 같이 동작합니다.

- **VPS:** 릴레이 호스트에 `tunnel.ssh`가 설정되어 있으면 tapflow는 시작할 때마다 SSH 키로 VPS에 로그인해 rathole 서버를 시작합니다. Ctrl+C나 `SIGTERM`으로 tapflow를 중지하면 `Stopping the tunnel…`을 출력하고 SSH로 서버 중지를 시도하며 최대 5초 기다린 뒤 종료합니다. SSH 연결이 실패하거나 중지하는 동안 Ctrl+C를 다시 누르거나 tapflow가 다른 방식으로 종료되면 서버가 계속 실행될 수 있습니다. 이 서버는 다음에 시작할 때 교체됩니다.
- **릴레이 호스트:** rathole 클라이언트는 들어온 연결을 `4000`이 아닌 릴레이의 터널 포트로 전달합니다. 터널 포트의 기본값은 `4001`이며 릴레이 자체가 `4001`에서 실행되면 `4002`입니다. 다른 포트를 사용하려면 `TAPFLOW_TUNNEL_PORT` 또는 `local.tunnelPort`를 설정하세요.

## 관련 문서 {#related}

- [HTTPS](/ko/operate/https): LAN이나 터널에서 더 부드러운 스트림을 받는 방법을 안내합니다.
- [배포 방식 선택](/ko/operate/deployment): 릴레이와 에이전트를 실행할 곳을 안내합니다.
- [설정 파일](/ko/reference/configuration#터널): 모든 `tunnel` 키를 안내합니다.
