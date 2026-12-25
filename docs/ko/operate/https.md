---
title: HTTPS
description: "릴레이를 HTTPS로 제공하면 팀원의 브라우저가 스트림을 하드웨어로 디코딩하고 LAN의 팀원은 네이티브 해상도를 받을 수 있습니다. DNS 계정에서 인증서를 발급받거나 기존 인증서를 사용하거나 Tailscale 또는 VPS로 HTTPS를 사용할 수 있습니다."
---

# HTTPS

릴레이를 HTTPS로 제공하면 팀원이 더 부드러운 스트림을 받을 수 있습니다. HTTPS 페이지에서 WebCodecs를 지원하는 브라우저는 WebCodecs로 스트림을 디코딩하고 대시보드에는 **Standard** 대신 **Smooth**가 표시됩니다. 컴퓨터가 지원하면 하드웨어로 디코딩합니다. LAN의 브라우저에서 세션을 시작한 팀원은 1280 px로 제한된 스트림 대신 기기의 네이티브 해상도로 스트림을 받습니다. 자세한 기준은 [스트림 품질](/ko/operate/streaming-quality)을 참고하세요.

HTTPS는 선택 사항입니다. Standard는 설정 없이 사용할 수 있으며 HTTPS는 나중에 추가해도 됩니다. 릴레이에 직접 인증서를 설정했다면 다른 컴퓨터의 에이전트를 `wss://` 주소로 다시 시작하세요.

## 방식 선택 {#pick-a-method}

| 팀원의 릴레이 접속 방식 | 방식 | 필요한 것 |
|---|---|---|
| 같은 LAN에서 직접 접속 | [DNS 계정에서 발급받은 인증서](#dns-auto-issue) | Cloudflare나 Vercel에서 DNS를 관리하는 도메인과 DNS 공급자의 API 토큰 |
| 같은 LAN에서 직접 접속 | [기존 인증서](#import-cert) | 인증서와 키 파일(예: 내부 인증 기관에서 발급받은 인증서) |
| Tailscale로 접속 | [`tailscale serve`](#tailscale) | MagicDNS와 HTTPS 인증서가 활성화된 tailnet |
| rathole을 사용하는 VPS로 접속 | [VPS의 Caddy](/ko/operate/external-access#_1-set-up-caddy-for-https-on-the-vps) | VPS를 가리키는 도메인 또는 sslip.io. VPS에서 HTTPS를 복호화합니다([외부 접속](/ko/operate/external-access)). |

터널을 사용하면 릴레이에 `tls` 설정이 필요하지 않습니다.

## DNS 계정에서 발급받은 인증서 {#dns-auto-issue}

릴레이는 도메인의 Let's Encrypt 인증서를 발급받고 만료 전에 갱신합니다. 도메인의 A 레코드도 릴레이 호스트의 LAN 주소로 지정하므로 팀원에게는 도메인만 알려 주면 됩니다. LAN 주소가 바뀌면 릴레이가 레코드도 업데이트합니다. 레코드를 그대로 유지해야 한다면 처음 시작하기 전에 `tls.publishAddress`를 `false`로 설정하고 도메인이 릴레이 호스트의 주소를 가리키도록 직접 설정하세요.

1. 릴레이 호스트에서 `tapflow init`을 실행하고 다음을 선택합니다.
   - **Tunnel provider**: None
   - **Streaming performance**: Smooth
   - **Certificate method**: Cloudflare DNS 또는 Vercel DNS
   - **Domain for tapflow**: 예를 들어 `tap.yourcompany.com`
2. `init`은 데이터 디렉터리에 토큰을 입력할 빈 줄이 있는 `.env`를 만듭니다. 기본 설치에서는 파일 경로가 `~/.tapflow/data/.env`입니다. `TAPFLOW_CLOUDFLARE_TOKEN=` 또는 `TAPFLOW_VERCEL_TOKEN=` 뒤에 DNS 공급자 토큰을 붙여 넣습니다. Vercel 팀의 도메인이라면 `TAPFLOW_VERCEL_TEAM_ID`도 추가합니다.
3. `tapflow start`로 릴레이를 시작합니다. 릴레이 전용 호스트에서는 `tapflow relay start`로 시작합니다. 배너에 `Relay  : https://<domain>:4000`이 표시됩니다.
4. 팀원에게 이 주소를 알려 줍니다. 인증서는 도메인에만 적용되므로 IP 주소나 `localhost`로 릴레이를 열면 인증서 경고가 표시됩니다.
5. 이제 릴레이는 HTTPS에만 응답합니다. 다른 컴퓨터의 에이전트는 각각 `--relay`에 `wss://`와 도메인을 넣어 다시 시작합니다. `tapflow relay start`가 이 명령을 출력합니다. 릴레이 호스트에서 `tapflow start`로 시작한 에이전트는 변경할 필요가 없으며 `tapflow agent start`로 시작한 에이전트에는 `--relay wss://localhost:4000`이 필요합니다. 인증서에 `localhost`가 없어도 이렇게 연결됩니다.

## 기존 인증서 {#import-cert}

내부 인증 기관에서 발급받았거나 구매한 인증서에 이 방식을 사용하세요. tapflow는 인증서를 갱신하지 않으므로 만료 전에 파일을 교체하고 릴레이를 다시 시작하세요.

1. 릴레이 호스트에서 `tapflow init`을 실행하고 **None**, **Smooth**, **Existing certificate**를 선택한 뒤 전체 체인(fullchain) 인증서와 개인 키의 경로를 입력합니다. 또는 `tapflow.config.json`에 `tls` 블록을 직접 추가합니다.

   ```json
   {
     "tls": {
       "mode": "import-cert",
       "certPath": "/path/to/fullchain.pem",
       "keyPath": "/path/to/privkey.pem"
     }
   }
   ```

2. DNS 또는 팀원의 각 컴퓨터에서 인증서의 이름이 릴레이 호스트의 LAN 주소를 가리키는지 확인합니다. 내부 인증 기관을 사용한다면 팀원의 각 컴퓨터가 인증 기관도 신뢰해야 합니다.
3. 릴레이를 시작합니다. 배너에 `tap.yourcompany.com`처럼 인증서의 첫 번째 호스트 이름이 표시됩니다.
4. [DNS 계정에서 발급받은 인증서](#dns-auto-issue)를 사용할 때처럼 다른 컴퓨터의 에이전트는 각각 `--relay`에 `wss://`와 인증서가 적용되는 호스트 이름을 넣어 다시 시작합니다. `localhost`는 쓰지 않습니다.

배너에 `localhost`가 표시된다면 tapflow가 표시할 단일 호스트 이름이 인증서에 없습니다. 예를 들어 인증서에 `*.yourcompany.com`만 있거나 IP 주소만 있을 수 있습니다. 인증서는 사용할 수 있으므로 인증서가 적용되는 이름이나 주소로 릴레이를 열고 팀원에게 그 주소를 알려 주세요.

## Tailscale로 접속 {#tailscale}

<a id="https로-더-부드러운-스트림-켜기-선택"></a>

`tailscale serve`는 릴레이 호스트에서 릴레이에 HTTPS를 붙입니다. Tailscale이 `*.ts.net` 인증서를 발급하고 갱신하므로 도메인이나 DNS 토큰이 필요하지 않습니다. 기본 tailnet 주소에서는 팀원이 최대 1000 px의 스트림을 받고 브라우저가 소프트웨어로 디코딩합니다. `tailscale serve`를 사용하면 네이티브 해상도로 받으며 브라우저가 지원하는 경우 하드웨어로 디코딩합니다.

릴레이에 `tls` 블록이 없어야 합니다. 먼저 [외부 접속](/ko/operate/external-access#tailscale-recommended)을 따라 Tailscale을 설정하세요.

1. Tailscale 관리 콘솔의 **DNS**에서 **MagicDNS**와 **HTTPS Certificates**를 켭니다. Tailscale은 머신 이름이 공개 Certificate Transparency 로그에 표시되는 데 동의하라고 요청합니다.
2. `tapflow start` 또는 `tapflow relay start`가 시작할 때 출력한 내용에서 터널 포트를 찾습니다. `TAPFLOW_TUNNEL_PORT`나 `local.tunnelPort`로 따로 지정하지 않았을 때 기본값은 `4001`입니다. 단, 릴레이 자체가 `4001`에서 실행되면 기본값은 `4002`입니다. 릴레이 호스트에서 그 포트를 HTTPS로 제공합니다. `4001`이라면 다음 명령을 실행합니다.

   ```sh
   tailscale serve --bg 4001
   ```

   ::: warning 릴레이 포트가 아니라 시작할 때 출력된 터널 포트를 제공하세요
   릴레이 자체 포트(기본값 `4000`)를 제공하면 tailnet의 어떤 도구나 스크립트든 로그인 없이 기기를 사용할 수 있습니다. 브라우저는 그래도 로그인해야 합니다. 터널 포트에서는 모든 연결에 로그인을 요청합니다. `tailscale serve reset`은 다른 서비스의 설정을 포함해 호스트의 모든 serve 설정을 지웁니다. 이전 설정에서 릴레이 자체 포트를 제공하고 있다면 `tailscale serve reset`을 실행한 다음 위 명령을 실행하고 다른 서비스도 다시 설정하세요. 이전 설정이 유지되는 동안 `tapflow start`와 `tapflow relay start`가 경고를 출력합니다.
   :::

3. 배너와 tapflow가 보내는 링크에 HTTPS 주소가 사용되도록 `tunnel` 블록의 `publicUrl`을 설정하고 릴레이를 다시 시작합니다.

   ```json
   {
     "tunnel": {
       "provider": "tailscale",
       "publicUrl": "https://your-hostname.tailnet.ts.net"
     }
   }
   ```

## 동작 확인 {#check}

릴레이 호스트에서 `localhost`로 열면 HTTPS가 없어도 **Smooth**가 표시되므로 다른 컴퓨터에서 확인하세요. HTTPS 주소로 대시보드를 열고 QA 세션을 시작하세요. WebCodecs를 지원하는 브라우저에서는 기기 아래의 프레임 레이트 옆에 **Smooth**가 표시됩니다. **Standard**가 표시된다면 페이지가 여전히 HTTP를 사용하거나 브라우저에서 WebCodecs를 사용할 수 없는 상태입니다. 이 라벨은 해상도가 아니라 브라우저가 스트림을 디코딩하는 방식을 나타냅니다.

## 팀원이 접속할 수 없는 경우 {#troubleshooting}

- **인증서 경고가 표시되는 경우**: 인증서가 적용되는 이름이나 주소로 릴레이를 여세요. DNS 계정에서 발급받은 인증서라면 도메인으로 접속해야 합니다. 기존 인증서를 사용한다면 팀원의 컴퓨터가 인증서를 발급한 인증 기관을 신뢰하는지도 확인하세요.
- **LAN에서 도메인이 열리지 않는 경우**: 일부 라우터는 사설 주소를 가리키는 공개 도메인을 차단합니다(DNS rebinding protection). 라우터에 예외를 추가하거나 로컬 DNS에서 도메인을 LAN 주소에 매핑하세요.
- **같은 Wi-Fi의 다른 컴퓨터 어디에도 접속할 수 없는 경우**: 게스트 네트워크에서 흔히 사용하는 클라이언트 격리 기능은 컴퓨터 간 트래픽을 차단합니다. 이 기능이 없는 네트워크나 유선 연결을 사용하세요.
- **스테이징 인증서로 테스트한 뒤 인증서 경고가 표시되는 경우**: 스테이징 인증서(`TAPFLOW_ACME_STAGING=1`)는 신뢰되지 않습니다. 프로덕션으로 전환한 뒤에도 브라우저에 이전 오류가 계속 표시될 수 있으므로 비공개 창에서 확인하세요.

## 관련 문서 {#related}

- [스트림 품질](/ko/operate/streaming-quality): 프로필과 해상도 제한을 안내합니다.
- [외부 접속](/ko/operate/external-access): Tailscale과 VPS + rathole을 안내합니다.
- [설정 파일](/ko/reference/configuration#https-secure-context): 모든 `tls` 키를 안내합니다.
