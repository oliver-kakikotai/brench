# 🌸 Sakura Dreams - 樱花之梦

让每一棵树都绽放春天的美丽 · Transform any tree into a blooming cherry blossom masterpiece

![Sakura Dreams](https://img.shields.io/badge/Status-Ready%20to%20Bloom-pink?style=for-the-badge)
![Powered by Fal.ai](https://img.shields.io/badge/Powered%20by-Fal.ai%20FLUX-blue?style=for-the-badge)

## ✨ 功能特点 Features

- 🌸 **AI 樱花生成**：使用 FLUX Pro + ControlNet Canny 精确生成樱花
- 🎨 **保留原始结构**：AI 会保留树干和枝条的形状，只添加樱花
- 📸 **支持拖拽上传**：方便快捷的图片上传体验
- 💾 **一键下载**：轻松保存生成的樱花图片
- 🌏 **中英双语**：完整的中英文界面支持

## 🚀 快速开始

### 1. 安装依赖

\`\`\`bash
npm install
\`\`\`

### 2. 获取 Fal.ai API Key

1. 访问 [Fal.ai Dashboard](https://fal.ai/dashboard/keys)
2. 注册/登录账户
3. 点击 "Create new key" 创建 API 密钥
4. 复制生成的 API Key（格式：`xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`）

### 3. 启动服务

打开**两个**终端窗口：

**终端 1 - 启动前端服务器：**
\`\`\`bash
npm run dev
\`\`\`

**终端 2 - 启动后端 API 服务器：**
\`\`\`bash
npm run server
\`\`\`

### 4. 访问应用

- 前端界面：http://localhost:5173/
- 后端 API：http://localhost:3001/
- 健康检查：http://localhost:3001/health

### 5. 开始生成樱花

1. 在浏览器中打开 http://localhost:5173/
2. 在 API Key 输入框中粘贴您的 Fal.ai API Key
3. 上传一张树木照片（拖拽或点击上传）
4. 点击"绽放樱花 Generate Sakura"按钮
5. 等待 10-30 秒，欣赏您的樱花杰作！
6. 点击"下载 Download"保存图片

## 🔑 API Key 配置说明

### 方式 1：网页输入（推荐）

直接在网页的 API Key 输入框中粘贴您的 Fal.ai API Key。

**优点：**
- ✅ 简单方便，无需修改代码
- ✅ 每次使用可以更换不同的 Key
- ✅ 不会将 Key 提交到代码仓库

### 方式 2：环境变量（可选）

如果您希望将 API Key 配置在环境变量中：

1. 在项目根目录创建 \`.env\` 文件：

\`\`\`bash
FAL_KEY=your-api-key-here
\`\`\`

2. 修改 \`server.js\` 第 24 行：

\`\`\`javascript
// 从环境变量或请求体获取 API Key
const apiKey = process.env.FAL_KEY || req.body.apiKey;
\`\`\`

3. 安装 dotenv：

\`\`\`bash
npm install dotenv
\`\`\`

4. 在 \`server.js\` 顶部添加：

\`\`\`javascript
import 'dotenv/config';
\`\`\`

**注意：** 如果使用 \`.env\` 文件，请确保将其添加到 \`.gitignore\` 中！

## 📖 技术栈

- **前端**：React 19 + Vite
- **样式**：Tailwind CSS
- **后端**：Express.js
- **AI SDK**：@fal-ai/client
- **AI 模型**：Fal.ai FLUX Pro with ControlNet Canny
- **图标**：Lucide React

## 🎨 AI 模型说明

### FLUX Pro + ControlNet Canny

本项目使用 Fal.ai 的 **FLUX Pro with ControlNet Canny** 模型：

- 📌 **模型 ID**: \`fal-ai/flux-pro/v1.1/canny\`
- 🎯 **优势**：精确保留图片边缘和轮廓
- 🌳 **效果**：完美保留树干和枝条结构，只在枝条上添加樱花
- ⚡ **速度**：生成时间约 10-30 秒
- 💰 **成本**：约 $0.05 / 张图片

### Prompt 设计

系统使用精心优化的 Prompt 来生成逼真的樱花：

\`\`\`
正向提示词：
- masterpiece, best quality, ultra detailed, photorealistic
- vibrant pink cherry blossoms in full bloom
- delicate sakura petals on every branch
- Keep the original tree trunk and branch structure EXACTLY the same

负向提示词：
- ugly, low quality, blurry, distorted
- bare branches, dead tree, autumn leaves
- winter scene, artificial, cartoon
\`\`\`

### 关键参数

- \`control_strength: 0.85\` - 高控制强度，精确保留边缘
- \`num_inference_steps: 28\` - 平衡质量和速度
- \`guidance_scale: 3.5\` - FLUX 模型的最佳引导系数

## 💰 成本说明

### Fal.ai 定价

- **新用户**：通常有免费试用额度
- **FLUX Pro Canny**：约 $0.05 / 图片
- **充值**：最低 $5，可生成约 100 张高质量图片

### 降低成本的方式

如果希望降低成本，可以修改 \`server.js\` 第 61 行，使用免费模型：

\`\`\`javascript
// 原代码（FLUX Pro - 付费）
const result = await fal.subscribe("fal-ai/flux-pro/v1.1/canny", {

// 改为（FLUX Dev - 免费/低价）
const result = await fal.subscribe("fal-ai/flux/dev/image-to-image", {
\`\`\`

## 🛠️ 故障排除

### 问题 1：API Key 输入后提示 "Invalid API Key"

**解决方案：**
1. 确认 API Key 格式正确（应为 UUID 格式）
2. 检查 Key 是否已激活
3. 访问 https://fal.ai/dashboard/keys 重新生成 Key

### 问题 2：生成失败，提示 "Insufficient credit"

**解决方案：**
1. 访问 https://fal.ai/dashboard/billing
2. 充值账户（最低 $5）
3. 等待几分钟后重试

### 问题 3：后端服务器无法启动

**解决方案：**
\`\`\`bash
# 确认端口 3001 未被占用
lsof -ti:3001 | xargs kill -9

# 重新安装依赖
rm -rf node_modules package-lock.json
npm install

# 重启服务器
npm run server
\`\`\`

### 问题 4：生成的图片没有樱花

**解决方案：**
1. 确保上传的是清晰的树木照片
2. 树木最好有明显的枝条结构
3. 避免使用过于模糊或过暗的图片

## 📝 开发说明

### 项目结构

\`\`\`
sakura-dreams/
├── src/
│   ├── App.jsx          # 前端主组件
│   ├── main.jsx         # React 入口
│   └── index.css        # Tailwind CSS
├── server.js            # 后端 API 服务器
├── package.json         # 项目配置
├── vite.config.js       # Vite 配置
└── README.md           # 本文档
\`\`\`

### 修改 AI 模型

如需使用其他 Fal.ai 模型，修改 \`server.js\` 第 61 行：

\`\`\`javascript
const result = await fal.subscribe("your-model-id", {
  // 参数配置
});
\`\`\`

可用模型：
- \`fal-ai/flux-pro/v1.1/canny\` - 最佳质量（当前使用）
- \`fal-ai/flux/dev/controlnet-canny\` - 免费/低价
- \`fal-ai/flux/dev/image-to-image\` - 基础图生图

## 🌟 致谢

- [Fal.ai](https://fal.ai/) - 提供强大的 AI 图像生成服务
- [FLUX](https://blackforestlabs.ai/) - 高质量的图像生成模型
- [Lucide Icons](https://lucide.dev/) - 精美的图标库

## 📄 许可证

MIT License

---

Made with 💖 | Powered by Fal.ai FLUX Pro + ControlNet Canny
