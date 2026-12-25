# imKey Connect Studio

独立的 ETH + Tron WebUSB 演示站。默认选中 **Real WebUSB**。没有设备时可切换到 **Interactive Simulator**，模拟器默认使用 **Manual Confirm**。加载页面、连接、签名和验签均无需 RPC。Pay Protocol 是演示订单，不连接商户后台，不处理真实订单。

## 本地联调

使用 Node.js 22、Yarn Classic 1.22 和 npm 10。以下命令从仓库根目录开始运行。

```sh
yarn install --frozen-lockfile
yarn build
yarn build:rollup
cd demo
npm ci
npm run dev
```

访问终端显示的 localhost 地址。Vite 将 `@imkey/web3-provider` 指向 `../dist/imkey-web3-provider.esm.js`，TypeScript 使用 `../dist/index.d.ts`。修改 SDK 后在根目录重跑 `yarn build:rollup` 并刷新页面。独立的 npm 锁文件只管理 Demo 依赖。浏览器入口在应用之前加载 Buffer、process 和 global，events 由浏览器构建和 Vite 别名解析。

## 现场演示

1. 先切换到 **Interactive Simulator**，再在收银台点击“连接 imKey”，看状态条里的两链地址和 Tron Applet。修改订单金额、地址或币种，核对右侧预览。USDT 可跨网络保留输入，切换原生币使用示例金额，不计算汇率。
2. 点击“确认并签名”。模拟器从设备收到的 APDU 解析屏显，按 C、Cancel 或 Esc 可触发 6940，再试时按 OK。查看恢复地址及签名载荷。切到 Tron 再签一次，展开“实时日志”检查只有一个 connected 事件。
3. 点击黄色“仅演示用测试密钥”打开设置。Auto Approve 可自动确认。切换到 Legacy Applet 或 Applet Not Installed 会断开当前会话，再次连接可复现升级或安装提示，Ethereum 可单独使用。切回 Normal 后重新连接。
4. 在 Ethereum 和 Tron 标签页验证具体接口。Tron 的“断开 Tron”只结束该链会话，顶部“断开连接”释放共享 USB。应用新 BIP44 路径会复用设备管理器并重建验证台，Ethereum 网络配置恢复默认。“快速集成”里的代码按分支 SDK API 编写，示例需要宿主项目安装对应 SDK、ethers v5 或 TronWeb v6。

模拟器从两组公开固定种子按链和 BIP44 路径派生 secp256k1 测试密钥。**请勿向测试地址转入资金或输入真实私钥。** 它只替代 APDU 传输端，Connector、Provider、Adapter、分包和签名恢复均来自本地 SDK。模拟器不覆盖物理 USB、HID 分帧或真实固件。

## 真机与网络

- 用 Chrome 或 Edge 在 HTTPS 或 localhost 打开，确认站点允许 WebUSB。普通 HTTP 局域网域名无法可靠使用 WebUSB 或剪贴板。通过数据线连接并解锁 imKey，退出其他占用设备的程序，确认已选中 Real WebUSB，点击“连接 imKey”并在浏览器授权。按硬件屏幕核对，Tron 应用需 v1.0.51 或更高。网页的真机弹窗仅作引导，操作在设备上完成。
- 请用专用测试账户。收银台固定为主网参数，Tron 离线样本使用已过期区块引用，Ethereum 离线签名仍可能被第三方广播。**不要分享真实账户的已签名交易**。本地验签只说明签名恢复地址匹配，不表示已付款或已上链。
- 模拟器禁用两链主网广播。日志保留最新 300 条，真机 APDU 仅记录头和状态，模拟器日志可能包括完整消息、地址和签名。复制前请检查，演示结束后清空日志并断开。

### 选择节点

加载页面、切换标签或填入节点均不会请求公共 RPC。推荐先用 Sepolia 和 Nile 联调。以下配置都可省略，在 `demo/` 下复制 `.env.example` 为 `.env.local` 后按需修改，重启开发服务器或重新构建。页面也可临时输入节点。

| 网络 | 默认节点 | 构建变量 |
| --- | --- | --- |
| Ethereum Mainnet | `https://ethereum-rpc.publicnode.com` | `VITE_ETH_MAINNET_RPC` |
| Sepolia | `https://ethereum-sepolia-rpc.publicnode.com` | `VITE_ETH_SEPOLIA_RPC` |
| Tron Mainnet | `https://api.trongrid.io` | `VITE_TRON_MAINNET_HOST` |
| Nile | `https://nile.trongrid.io` | `VITE_TRON_NILE_HOST` |
| Shasta | `https://api.shasta.trongrid.io` | `VITE_TRON_SHASTA_HOST` |

Ethereum 推荐节点默认采用免 Key 的 PublicNode，需要项目专属配额时可使用 Alchemy 或 Infura。Tron 默认预填对应网络的 TronGrid FullNode，主网建议申请免费 TronGrid Key。直连时节点须允许浏览器跨域请求，页面选填的 `TRON-PRO-API-KEY` 会发给所选节点，请先确认域名。共享环境优先使用下方的同源反代并将页面 Key 留空。

节点地址可用 HTTPS、本机 HTTP 或以单个 `/` 开头的同源路径。**所有 `VITE_*` 变量会进入前端构建产物，请勿填写 API Key 或含密钥的 URL。** Vite 开发和预览服务器本身没有配置 RPC 转发。

### Ethereum 联调

1. 连接账户，选择网络，填入推荐节点或自定义 RPC，点击“添加并切换网络”检查 `eth_chainId`。RPC 留空再应用即可离线签名，此时 `https://offline.invalid` 只用于满足 SDK 参数要求。`enable()` 需要有效 RPC。
2. 主网可选 USDT 或 USDC。Sepolia 或自定义网络请选择“ERC-20 · 自定义代币”，填写目标网络的合约地址。点击“查询余额”获取 ETH 和所选代币余额。自定义代币会尝试读取 `symbol()` 与 `decimals()`，若读取精度失败，请核对并手动填写，默认 6 位。
3. 填好收款地址、金额和交易格式，点击“同步 Nonce & Gas”获取 pending Nonce、费用建议和 Gas Limit。Type 0 使用 Gas Price，Type 2 使用 Max Fee 和 Priority Fee。修改交易内容后请重新同步，估算失败时先核实余额和调用参数。
4. 核对预览，签名并验签。自定义代币按通用合约调用处理，设备显示合约地址和 0 ETH，须独立核对合约、精度、金额、收款地址和 Data。点击“签名并广播”并确认后，`eth_sendTransaction` 会重新签名并提交。Type 2 的 txHash 按完整 raw 解析。主网与 Sepolia 可通过 Etherscan 链接跟踪确认状态。

### Tron 联调

1. 连接 Tron 账户，确认网络与 FullNode 匹配。Host 只填根地址，Demo 会追加 `/wallet/...`。主网预设 USDT/USDC，Nile 预设 USDT，使用其他合约前请核实地址和精度。点击“查询余额”通过 `getaccount` 查询 TRX，未激活地址显示 0 TRX。选择代币后通过 `triggerconstantcontract` 查询 TRC-20 余额。
2. 离线构造只生成测试样本。点击在线构造后，TRX 使用 `/wallet/createtransaction`，合约使用 `/wallet/triggersmartcontract`。页面会本地重编交易，比对原始字节与 txID。合约调用 fee_limit 为 100 TRX。
3. 仅在线构造、验签通过、未过期的交易可独立确认后调用 `/wallet/broadcasttransaction`。原始盲签和自定义显式 preview 禁用广播。自定义 preview 只改变显示文字，务必独立核实数据。节点接收后可用 txID 在对应网络的 Tronscan 查看上链结果。

## 构建和验证

以下命令在 `demo/` 下运行。

```sh
npm run type-check
npm test
npm run build
npm run preview
```

Vitest 在本地 SDK 浏览器包上测试签名、拒绝、共享会话、预览与网关校验。浏览器验收使用本机 Chrome，无需硬件、外部 RPC 或真实广播。测试会在本机启动临时服务器，开发态占用 5187，预览占用 4187。可用 `CHROME_CHANNEL=msedge` 选择已安装的 Edge。

```sh
npm run test:browser
PREVIEW=1 npm run test:browser
```

## Dev / staging 部署

将 **demo/dist/ 的内容** 上传到静态站点，使用 HTTPS。默认 `base: './'`，支持根路径或以斜杠结尾的子目录。以下示例将前缀固定为 `/studio/`。

```sh
VITE_BASE_PATH=/studio/ npm run build
VITE_BASE_PATH=/studio/ PREVIEW=1 npm run test:browser
```

Docker 使用仓库根作为构建上下文，需包含本分支的全部 SDK 源文件。使用支持 Dockerfile 专属忽略文件的 BuildKit。以下命令从仓库根目录开始运行。

```sh
docker build -f demo/Dockerfile -t imkey-connect-studio:dev .
docker run --rm -p 127.0.0.1:8080:80 imkey-connect-studio:dev
```

然后访问 http://localhost:8080/ 。镜像构建会先构建 SDK 和 Demo、运行类型检查和 Vitest，最终镜像仅使用 nginx:alpine 和静态产物。Nginx 对 HTML 重新验证，带哈希的 assets 缓存一年，缺失资源返回 404，其余路径回退到 index.html。

部署至 `https://dev.example.com/studio/` 时，在入口代理终止 TLS，保留尾斜杠并将前缀剥离后转发到容器根路径。可用 `--build-arg VITE_BASE_PATH=/studio/` 固定构建前缀。入口 Nginx 可采用以下配置。

```nginx
location = /studio { return 301 /studio/; }
location /studio/ {
    proxy_pass http://imkey-connect-studio:80/;
}
```

验收时打开站点，确认脚本和动态加载的快速集成代码均可访问，再通过模拟器完成两链签名。真机验收需另行连接实物检查 USB 授权、屏幕、按键和拔插。

### 通过 Nginx 注入 API Key

在受控的 HTTPS 入口启用 [nginx.conf](nginx.conf) 中注释的 `location ^~ /rpc/` 模板。将它与 `location /studio/` 放在同一个 `server` 下。同源路径从站点根目录解析，部署在 `/studio/` 时，`/rpc/eth-sepolia` 仍指向 `https://dev.example.com/rpc/eth-sepolia`。

1. 只启用需要的网络。在服务器端用受保护的配置文件替换 Alchemy、Infura 和 TronGrid 的占位符，检查 CA 证书路径。主网 TronGrid 通过 `proxy_set_header TRON-PRO-API-KEY` 注入密钥。不要将含密钥的配置放入仓库、镜像、静态目录或共享日志。
2. 在入口为 `/rpc/` 配置访问控制和限流，避免他人消耗配额。模板仅转发 POST，关闭透传浏览器请求头。ETH 精确匹配后转到上游项目 URL。Tron 保留尾斜杠，例如 `/rpc/tron-nile/wallet/getaccount` 会转到 `https://nile.trongrid.io/wallet/getaccount`。在入口运行 `nginx -t` 检查后再启用。
3. 在 `demo/.env.local` 配置下列公开路径后运行 `npm run build`，或直接在页面输入相应路径。Shasta 可保留直连，也可参照 Nile 另加代理。

```dotenv
VITE_ETH_MAINNET_RPC=/rpc/eth-mainnet
VITE_ETH_SEPOLIA_RPC=/rpc/eth-sepolia
VITE_TRON_MAINNET_HOST=/rpc/tron-mainnet
VITE_TRON_NILE_HOST=/rpc/tron-nile
```

Docker 构建上下文排除 `demo/.env*`，请从仓库根目录传入同名构建参数。运行时修改容器环境变量不会改写已生成的静态资源。

```sh
docker build -f demo/Dockerfile -t imkey-connect-studio:dev \
  --build-arg VITE_BASE_PATH=/studio/ \
  --build-arg VITE_ETH_MAINNET_RPC=/rpc/eth-mainnet \
  --build-arg VITE_ETH_SEPOLIA_RPC=/rpc/eth-sepolia \
  --build-arg VITE_TRON_MAINNET_HOST=/rpc/tron-mainnet \
  --build-arg VITE_TRON_NILE_HOST=/rpc/tron-nile .
```
