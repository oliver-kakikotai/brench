import 'dotenv/config';
import express from 'express';
import cors from 'cors';

const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json({ limit: '50mb' }));

const REPLICATE_TOKEN = process.env.REPLICATE_API_TOKEN;

// ControlNet Canny (SD 1.5) - jagilley/controlnet-canny
// This extracts edge lines from your tree, then generates cherry blossoms
// that strictly follow the EXACT same branch structure.
const CONTROLNET_VERSION = 'aff48af9c68d162388d230a2ab003f68d2638d88';

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    message: 'Sakura Dreams API Server is running',
    model: 'Replicate SD + ControlNet Canny',
    token_configured: !!REPLICATE_TOKEN,
  });
});

// Poll Replicate until the prediction finishes
async function waitForPrediction(predictionId) {
  const url = `https://api.replicate.com/v1/predictions/${predictionId}`;
  const headers = { Authorization: `Token ${REPLICATE_TOKEN}` };

  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const res = await fetch(url, { headers });
    const data = await res.json();

    console.log(`⏳ Status: ${data.status} (${i * 2}s)`);

    if (data.status === 'succeeded') return data;
    if (data.status === 'failed' || data.status === 'canceled') {
      throw new Error(`Prediction ${data.status}: ${data.error || 'unknown error'}`);
    }
  }
  throw new Error('Prediction timed out after 4 minutes');
}

// 🌸 Main generation endpoint
app.post('/api/generate', async (req, res) => {
  try {
    const { imageData } = req.body;

    if (!REPLICATE_TOKEN) {
      return res.status(400).json({
        error: 'REPLICATE_API_TOKEN not configured',
        message: 'Please add REPLICATE_API_TOKEN to your .env file. Get one at https://replicate.com/account/api-tokens',
      });
    }

    if (!imageData) {
      return res.status(400).json({ error: 'Image data is required' });
    }

    console.log('🌸 Starting ControlNet Canny cherry blossom generation...');
    console.log('🔍 ControlNet will extract tree branch edges and preserve them exactly');

    // Start prediction on Replicate
    const startRes = await fetch('https://api.replicate.com/v1/predictions', {
      method: 'POST',
      headers: {
        Authorization: `Token ${REPLICATE_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        version: CONTROLNET_VERSION,
        input: {
          // The original tree image — ControlNet Canny will extract its branch edges
          image: imageData,
          prompt:
            'cherry blossom tree, sakura flowers in full bloom, pink petals covering every branch, photorealistic, spring season, beautiful nature photography, 8k, sharp details, cinematic lighting, petals falling',
          negative_prompt:
            'ugly, blurry, bad quality, deformed, low resolution, green leaves, summer, artificial, cartoon, anime, painting, sketch, watermark, text',
          structure: 'canny',
          // Controls how strongly ControlNet enforces the original branch structure
          // Range: 1–2. Higher = branches preserved more strictly.
          scale: 9,
          // Edge detection thresholds for canny (lower = more edges captured)
          low_threshold: 80,
          high_threshold: 200,
          image_resolution: '768',
          ddim_steps: 30,
          eta: 0,
          seed: -1,
          num_samples: '1',
        },
      }),
    });

    if (!startRes.ok) {
      const err = await startRes.json();
      throw new Error(`Replicate API error: ${err.detail || JSON.stringify(err)}`);
    }

    const prediction = await startRes.json();
    console.log(`✅ Prediction started: ${prediction.id}`);

    // Wait for result
    const result = await waitForPrediction(prediction.id);

    // Output is [canny_edge_map, generated_image] — we want the last one
    const outputImages = result.output;
    if (!outputImages || outputImages.length === 0) {
      throw new Error('No output images returned');
    }

    // The generated cherry blossom image is the last item
    const generatedImageUrl = outputImages[outputImages.length - 1];

    console.log('✅ Cherry blossom generation complete!');
    console.log(`🖼  Output: ${generatedImageUrl}`);

    res.json({
      success: true,
      image: generatedImageUrl,
      // Also return the canny edge map for debugging if needed
      edge_map: outputImages.length > 1 ? outputImages[0] : null,
    });
  } catch (error) {
    console.error('❌ Generation error:', error);

    if (error.message?.includes('401') || error.message?.includes('Unauthenticated')) {
      return res.status(401).json({
        error: 'Invalid API token',
        message: 'Check your REPLICATE_API_TOKEN at https://replicate.com/account/api-tokens',
      });
    }

    res.status(500).json({
      error: 'Generation failed',
      message: error.message || 'Unknown error occurred',
    });
  }
});

app.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════════════╗
║  🌸 Sakura Dreams API Server Started 🌸        ║
╠════════════════════════════════════════════════╣
║  Server:  http://localhost:${PORT}              ║
║  Health:  http://localhost:${PORT}/health      ║
║  Engine:  Replicate SD + ControlNet Canny      ║
║  Token:   ${REPLICATE_TOKEN ? '✅ Configured' : '❌ Missing (add to .env)'}             ║
╚════════════════════════════════════════════════╝
  `);
});
