# Services

A collection of self-hosted services managed w/ Docker Compose.

## Prerequisites

- Docker and Docker Compose
- Create the shared network for the DNS servers before starting lancache or pihole:
  ```
  docker network create --subnet=172.28.0.0/16 lancache-net
  ```
  
## Configuration

Each service with a `.env.example` file requires configuration before first run. Copy the example file to `.env` and edit the placeholder values.

## Network Layout

Lancache and Pi-hole share the `lancache-net` network (172.28.0.0/16). Pi-hole is assigned 172.28.0.10 and serves as the upstream DNS for Lancache.
Other DNS services such as `Unbound` may be added later but are not currently included in this setup.

```mermaid

flowchart TD

    subgraph INTERNET["Outside Internet"]
      CF["Cloudflare edge"]
      MULLVADEXIT["Mullvad Exit Node"]
      Upstream["Public DNS, 1.1.1.1 / 1.0.0.1"]
    end

    subgraph LAN["LAN 192.XXX.XXX.XXX/XX"]

        subgraph GATEWAY["Gateway"]
          MULLVAD[Mullvad VPN Client]
          Router["Router / switch, 192.168.XXX.XXX"]
        end

        subgraph PI3["Pi 3 Reverse Proxy 192.168.XXX.XXX"]
            Tunnel["cloudflared\nsdvnci.com"]
            Nginx["nginx\n80/443"]
        end

        subgraph APP["App Host Server, 192.168.XXX.XXX"]
            Pihole["Pi-hole\n53/8088/8443"]
            Unbound["Unbound\n:53"]
            Immich["Immich\n:2283"]
            Portainer["Portainer\n:9443"]
            Portfolio["sdvnci.com webapp\n:5000"]
        end
    end
    
    CF == "sdvnci.com Tunnel" ==> Router
    MULLVAD <==> MULLVADEXIT 
    MULLVADEXIT <-- "Upstream DNS resolution for Unbound" --> Upstream
    
    
    MULLVAD <--> |"All Clients Subscribed except Reverse Proxy"| Router
    Router == sdvnci.com Tunnel ==> PI3
    Router --> |"DHCP Client DNS"| Pihole
    
    Tunnel --> Nginx
    Nginx == sdvnci.com ==> Portfolio
    Nginx == mmich.sdvnci.com ==> Immich

    Portainer -.-> Pihole & Immich & Unbound & Portfolio

    Pihole -->|Resolving| Unbound
    Unbound --> |Route Forwarding Through Mullvad Tunnel| Router
```

## Services

### Immich

Photo and video management server with machine learning capabilities.

| Port | Service |
|------|---------|
| 2283 | Web UI |

```
cd immich
cp .env.example .env
docker compose up -d
```

> Machine learning (smart search, facial recognition, duplicate detection) uses Intel OpenVINO on the integrated GPU and is capped at 3 GB of RAM in `docker-compose.yaml`. Hardware transcoding uses Intel QuickSync through `hwaccel.transcoding.yml`. If the host runs low on memory, set `IMMICH_MACHINE_LEARNING_ENABLED=false` in `.env` and stop the `immich-machine-learning` service.

<table>
  <tr>
    <th>Image</th>
    <th>description</th>
  </tr>
  <tr>
    <td><img src="/media/immich_rocm_support.png" alt="Immich w/ rocm support" height="600"> </td>
    <td>Here you can see the dashboard with the ROCm support enabled, used with an RX6800.</td>
  </tr>
  <tr>
    <td><img src="/media/immich_appview.png" alt="Immich w/ rocm support" height="600"</td>
    <td>Here's the regular app view once set up. It's almost identical in featureset to Google photos.</td>
  </tr>
</table>


### Nextcloud

File sync and share platform, with PostgreSQL, Valkey and a cron container for background jobs. Everything lives under `DATA_DIR` on the SSD. Served as cloud.sdvnci.com through Pangolin, which terminates HTTPS.

| Port | Service |
|------|---------|
| 8081 (configurable) | Web UI (HTTP) |

```
cd nextcloud
cp .env.example .env   # set ADMIN_PASSWORD and DB_PASSWORD
docker compose up -d
```

> The admin account is created from `.env` on the first start only; change its password in Nextcloud afterwards.

> Nextcloud and Immich share the external `shared` Docker network (create it once with `docker network create shared`), so they reach each other as `http://immich_server:2283` and `http://nextcloud`.

### Pi-hole

Network-wide ad blocking DNS server. Configured to run on the lancache network as an upstream DNS resolver.

| Port | Service |
|------|---------|
| 8088 | Web UI (HTTP) |
| 8443 | Web UI (HTTPS) |
| 8053 | DNS |

```
cd pihole
cp .env.example .env
docker compose up -d
```

<table>
  <tr>
    <th>Image</th>
    <th>description</th>
  </tr>
  <tr>
    <td><img src="/media/armbian_install.png" alt="Immich w/ rocm support" height="600"> </td>
    <td>For my purposes, ive found that something as low power as an Orange pi Zero is more than enough to run a pihole instance, including Unbound as well.</td>
  </tr>
  <tr>
    <td><img src="/media/pihole_dashboard.png" alt="Immich w/ rocm support" height="600"> </td>
    <td>Pihole dashboard showing the blocking behaviour over time. Only 5 blocklists are used, but offer about 90% coverage on most adblocking tests.</td>
  </tr>
</table>


### Portainer

Docker management UI.

| Port | Service |
|------|---------|
| 9443 | Web UI (HTTPS) |

```
cd portainer
docker compose up -d
```

<table>
  <tr>
    <th>Image</th>
    <th>description</th>
  </tr>
  <tr>
    <td><img src="/media/portainer_dashboard.png" alt="Immich w/ rocm support" height="600"> </td>
    <td>Portainer dashboard. In this example the only things running are portainer iself and a pihole instance</td>
  </tr>
</table>

### Open WebUI

Web interface for Ollama. Requires Ollama running on the host at port 11434.

| Port | Service |
|------|---------|
| 3000 | Web UI |

```
cd webui
docker compose up -d
```

#### Firewall rule (if needed):
```
sudo firewall-cmd --zone=public --add-port=3000/tcp --permanent
sudo firewall-cmd --reload
```

<table>
  <tr>
    <th>Dashboard Splash Page</th>
    <th>description</th>
  </tr>
  <tr>
    <td><img src="/media/webui_landing.png" alt="Immich w/ rocm support" height="600"> </td>
    <td><img src="/media/webui_convo.png" alt="Immich w/ rocm support" height="600"></td>
  </tr>
</table>


### Gitlab CE

Gitlab CE instance. Especially useful with the decline of Github as a service. Served as gitlab.sdvnci.com through Pangolin, which terminates HTTPS; git over SSH uses a raw TCP resource on the same port as the LAN. Includes a CI runner that starts each job in its own container on the host's Docker (4 at once). Jobs can use the host's Docker, so sign-ups stay disabled.

| Port | Service |
|------|---------|
| 8929 | Web UI (HTTP) |
| 2222 | Git over SSH |

```
cd gitlab
cp .env.example .env
docker compose up -d
```

> The initial `root` password is in `$DATA_DIR/config/initial_root_password` for 24 hours after the first start. Register the runner with a token from Admin → CI/CD → Runners → New instance runner: `docker exec gitlab-runner gitlab-runner register --url http://192.168.1.150:8929 --clone-url http://192.168.1.150:8929 --token <token> --executor docker --docker-image alpine:3.22 --docker-volumes /var/run/docker.sock:/var/run/docker.sock`, then set `concurrent = 4` in `$DATA_DIR/runner/config.toml`.
