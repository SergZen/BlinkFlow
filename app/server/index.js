import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import crypto from 'crypto';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import escapeHtml from 'escape-html';
import { Connection, PublicKey, SystemProgram, Transaction, clusterApiUrl } from '@solana/web3.js';
import { setupBot } from './bot.js';
import {
  createNonce,
  consumeNonce,
  createLinkCode,
  verifySignature,
  shortWallet
} from './tgLinks.js';
import { processWebhookBatch, setSyncStore, processSignature, setFrontendUrl } from './events.js';

// Connection to devnet
const connection = new Connection(process.env.SOLANA_RPC_URL_DEVNET || clusterApiUrl('devnet'), 'confirmed');
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

app.use('/api/helius/webhook', express.json({ limit: '2mb' }));
app.use(express.json());

const fontRegular = fs.readFileSync(path.join(__dirname, 'Roboto-Regular.ttf'));
const fontBold = fs.readFileSync(path.join(__dirname, 'Roboto-Bold.ttf'));
const logoData = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(__dirname, 'blinkFlow.jpg')).toString('base64');
const dealsData = JSON.parse(fs.readFileSync(path.join(__dirname, 'deals.json'), 'utf-8'));

// Setup Telegram Bot
const defaultBaseUrl = process.env.PUBLIC_BASE_URL || 'http://localhost:3001';
const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
setupBot(app, defaultBaseUrl, frontendUrl);
setFrontendUrl(frontendUrl);

// Solana Actions require specific CORS headers
const corsOptions = {
  origin: '*',
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Content-Encoding', 'Accept-Encoding'],
  exposedHeaders: ['X-Action-Version', 'X-Blockchain-Ids']
};

app.use(cors(corsOptions));
app.use(express.json());

// Add required Solana Actions headers
app.use((req, res, next) => {
  res.setHeader('X-Action-Version', '2.1.3'); // Current spec version
  res.setHeader('X-Blockchain-Ids', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'); // Solana mainnet
  next();
});

// Solana Actions root metadata
app.get('/actions.json', (req, res) => {
  res.json({
    rules: []
  });
});

// Serve the static logo for Telegram/Twitter previews
app.get('/logo.jpg', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/logo.jpg'));
});

// Serve the BlinkFlow logo for Blink previews
app.get('/blinkFlow.jpg', (req, res) => {
  res.sendFile(path.join(__dirname, 'blinkFlow.jpg'));
});

function detectNetwork(ua) {
  if (!ua) return 'default';
  if (/telegrambot/i.test(ua)) return 'telegram';
  if (/twitterbot/i.test(ua)) return 'twitter';
  if (/facebookexternalhit|facebot/i.test(ua)) return 'facebook';
  if (/linkedinbot/i.test(ua)) return 'linkedin';
  if (/discordbot/i.test(ua)) return 'discord';
  if (/whatsapp/i.test(ua)) return 'whatsapp';
  if (/slackbot/i.test(ua)) return 'slack';
  return 'default';
}

const networkProfiles = {
  telegram: { title: false, description: false, imageSize: false },
  twitter: { title: true, description: false, imageSize: true },
  facebook: { title: true, description: false, imageSize: true },
  linkedin: { title: true, description: false, imageSize: true },
  discord: { title: true, description: false, imageSize: true },
  whatsapp: { title: true, description: false, imageSize: true },
  slack: { title: true, description: false, imageSize: true },
  default: { title: true, description: false, imageSize: true }
};

function buildMetaTags(profile, { safeTitle, safeId, imageUrl, baseUrl }) {
  let tags = `
    <!-- OpenGraph tags for unfurling -->
    <meta property="og:site_name" content="BlinkFlow">
    <meta property="og:type" content="website">
    <meta property="og:image" content="${imageUrl}">
    
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:image" content="${imageUrl}">`;

  if (profile.title) {
    tags += `
    <meta property="og:title" content="${safeTitle}">
    <meta name="twitter:title" content="${safeTitle}">`;
  }
  
  if (profile.imageSize) {
    tags += `
    <meta property="og:image:width" content="1200">
    <meta property="og:image:height" content="630">
    <meta property="og:image:type" content="image/png">`;
  }
  
  return tags;
}

app.get('/deal/:id', (req, res) => {
  const { id } = req.params;
  const ua = req.get('user-agent') || '';
  const network = detectNetwork(ua);
  
  if (network === 'default' && /bot|crawler|spider|preview/i.test(ua)) {
    console.log(`[Deal ${id}] Crawler detected (default profile): ${ua.substring(0, 80)}`);
  } else {
    console.log(`[Deal ${id}] Detected network: ${network}, UA: ${ua.substring(0, 80)}`);
  }
  
  res.setHeader('Vary', 'User-Agent');

  const protocol = req.hostname === 'localhost' ? 'http' : 'https';
  const baseUrl = `${protocol}://${req.get('host')}`;
  
  const queryString = Object.keys(req.query).length > 0 ? '?' + new URLSearchParams(req.query).toString() : '';
  const foundDeal = dealsData.find(d => d.id === id);
  const title = foundDeal ? foundDeal.title : (req.query.title ? req.query.title : `BlinkFlow Deal: ${id}`);

  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  const localAppUrl = `${frontendUrl}/deal/${id}${queryString}`;
  const safeId = escapeHtml(id);
  const safeQueryString = escapeHtml(queryString);
  const titleParam = req.query.title ? req.query.title : 'BlinkFlow';
  const safeTitle = escapeHtml(titleParam);
  const imageUrl = `${baseUrl}/api/deal/${safeId}/og-image.png${safeQueryString}`;
  
  const profile = networkProfiles[network] || networkProfiles.default;
  const metaTags = buildMetaTags(profile, { safeTitle, safeId, imageUrl, baseUrl });
  
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>BlinkFlow</title>
    ${metaTags}
    
    <style>
        body { font-family: system-ui, sans-serif; background: #030712; color: #fff; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; text-align: center; }
        .card { background: #111827; padding: 2.5rem; border-radius: 1rem; border: 1px solid #1f2937; max-width: 400px; box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5); }
        h1 { margin-top: 0; color: #a855f7; font-size: 1.5rem; }
        p { color: #9ca3af; line-height: 1.5; margin-bottom: 1.5rem; }
        .btn { display: inline-block; background: #a855f7; color: white; text-decoration: none; padding: 0.75rem 1.5rem; border-radius: 0.5rem; font-weight: 500; transition: background 0.2s; }
        .btn:hover { background: #9333ea; }
        .spinner { border: 3px solid rgba(168, 85, 247, 0.2); border-top-color: #a855f7; border-radius: 50%; width: 24px; height: 24px; animation: spin 1s linear infinite; margin: 0 auto 1rem; }
        @keyframes spin { to { transform: rotate(360deg); } }
    </style>
</head>
<body>
    <div class="card">
        <div class="spinner"></div>
        <h1>Opening BlinkFlow...</h1>
        <p>Redirecting you to the secure payment page for deal <strong>${safeId}</strong>.</p>
        <a id="fallback-link" href="#" class="btn">Click here if not redirected</a>
    </div>

    <script>
        // dial.to is currently down globally (Vercel 503).
        // Redirecting to the local BlinkFlow React app instead.
        const localAppUrl = ${JSON.stringify(localAppUrl).replace(/</g, '\\u003c')};
        
        document.getElementById('fallback-link').href = localAppUrl;
        
        setTimeout(() => {
            window.location.href = localAppUrl;
        }, 1500); 
    </script>
</body>
</html>`);
});



const shortlinksPath = process.env.RAILWAY_ENVIRONMENT ? '/data/shortlinks.json' : path.join(__dirname, 'shortlinks.json');
let shortLinks = {};
try {
  shortLinks = JSON.parse(fs.readFileSync(shortlinksPath, 'utf-8'));
} catch (e) {
  shortLinks = {};
}

function isAllowedUrl(urlString) {
  try {
    const parsedUrl = new URL(urlString);
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    const publicBaseUrl = process.env.PUBLIC_BASE_URL || 'http://localhost:3001';
    
    const allowedOrigins = [
      new URL(frontendUrl).origin,
      new URL(publicBaseUrl).origin
    ];
    
    return allowedOrigins.includes(parsedUrl.origin);
  } catch (e) {
    return false;
  }
}

app.get('/api/shorten', (req, res) => {
  const { url } = req.query;
  if (!url || typeof url !== 'string') return res.status(400).json({ error: 'Missing or invalid url parameter' });
  
  if (url.length > 2000) {
    return res.status(400).json({ error: 'URL too long' });
  }

  if (!isAllowedUrl(url)) {
    return res.status(400).json({ error: 'URL origin not allowed for shortening' });
  }

  const protocol = req.hostname === 'localhost' ? 'http' : 'https';
  const baseUrl = `${protocol}://${req.get('host')}`;

  // De-duplicate: check if url already shortened
  for (const [existingCode, existingUrl] of Object.entries(shortLinks)) {
    if (existingUrl === url) {
      return res.json({ shortUrl: `${baseUrl}/s/${existingCode}`, shortened: true });
    }
  }

  if (Object.keys(shortLinks).length >= 5000) {
    return res.status(400).json({ error: 'Shortlink database full' });
  }
  
  try {
    let code;
    do {
      code = crypto.randomBytes(4).toString('hex').slice(0, 6);
    } while (shortLinks[code]);
    
    shortLinks[code] = url;
    fs.writeFileSync(shortlinksPath, JSON.stringify(shortLinks, null, 2));
    
    const shortUrl = `${baseUrl}/s/${code}`;
    return res.json({ shortUrl, shortened: true });
  } catch (error) {
    console.error('Local shortener error:', error);
    return res.json({ shortUrl: url, shortened: false });
  }
});

app.get('/s/:code', (req, res) => {
  const { code } = req.params;
  const targetUrl = shortLinks[code];
  if (targetUrl && isAllowedUrl(targetUrl)) {
    res.redirect(301, targetUrl);
  } else {
    res.status(404).send('Short URL not found, expired, or invalid');
  }
});

app.get('/api/deal/:id/og-image.png', async (req, res) => {
  try {
    const { id } = req.params;
    const foundDeal = dealsData.find(d => d.id === id);
    
    const baseTitle = foundDeal ? foundDeal.title : 'Escrow Deal';
    const baseAmount = foundDeal ? foundDeal.amount.toString() : '';
    const baseStatus = foundDeal ? foundDeal.status : 'Pending';
    const baseCustomer = foundDeal ? foundDeal.customer : '';
    const baseContractor = foundDeal ? (foundDeal.contractor || '') : '';

    const title = req.query.title || baseTitle;
    const amount = req.query.amount || baseAmount;
    const status = req.query.status || baseStatus;
    const customerWallet = req.query.customerWallet || baseCustomer;
    const contractorWallet = req.query.contractorWallet || baseContractor;

    const shorten = (addr) => addr && addr.length > 8 ? `${addr.slice(0, 4)}...${addr.slice(-4)}` : addr;

    let walletText = null;
    if (customerWallet && contractorWallet) {
      walletText = `Customer: ${shorten(customerWallet)}  ->  Contractor: ${shorten(contractorWallet)}`;
    } else if (customerWallet) {
      walletText = `Customer: ${shorten(customerWallet)}`;
    } else if (contractorWallet) {
      walletText = `Contractor: ${shorten(contractorWallet)}`;
    }

    const svg = await satori(
      {
        type: 'div',
        props: {
          style: {
            height: '100%',
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            backgroundImage: 'linear-gradient(135deg, #0F172A 0%, #020617 100%)',
            padding: '80px 80px 115px',
            fontFamily: 'Roboto',
          },
          children: [
            // Top row
            {
              type: 'div',
              props: {
                style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: { display: 'flex', alignItems: 'center', gap: '20px' },
                      children: [
                        {
                          type: 'div',
                          props: {
                            style: {
                              width: '140px', height: '140px', borderRadius: '50%', overflow: 'hidden', display: 'flex',
                              border: '2px solid rgba(255,255,255,0.15)'
                            },
                            children: [{ type: 'img', props: { src: logoData, style: { width: '100%', height: '100%', objectFit: 'cover' } } }]
                          }
                        },
                        {
                          type: 'span',
                          props: { 
                            style: { 
                              fontSize: '70px', color: '#e9d5ff', fontWeight: 700, 
                              letterSpacing: '4px', textShadow: '0 0 20px rgba(168, 85, 247, 0.6)'
                            }, 
                            children: 'BlinkFlow' 
                          }
                        }
                      ]
                    }
                  },
                  {
                    type: 'div',
                    props: {
                      style: {
                        display: 'flex', alignItems: 'center', padding: '16px 32px', borderRadius: '40px',
                        border: '2px solid rgba(255,255,255,0.15)',
                        color: '#fff', fontSize: '32px', fontWeight: 700,
                      },
                      children: [
                        { type: 'div', props: { style: { marginRight: '16px', width: '16px', height: '16px', borderRadius: '50%', backgroundColor: '#fff' } } },
                        status
                      ]
                    }
                  }
                ]
              }
            },
            // Middle
            {
              type: 'div',
              props: {
                style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', marginTop: '40px' },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: { display: 'flex', flexDirection: 'column', maxWidth: '65%' },
                      children: [
                        { type: 'span', props: { style: { color: '#94a3b8', fontSize: '28px', fontWeight: 700, marginBottom: '16px', textTransform: 'uppercase', letterSpacing: '2px' }, children: 'Escrow Deal' } },
                        { type: 'span', props: { style: { fontSize: '64px', color: '#f8fafc', fontWeight: 700, lineHeight: 1.1 }, children: title } },
                        { type: 'span', props: { style: { fontSize: '32px', color: '#64748b', marginTop: '16px' }, children: `ID: ${id}` } }
                      ]
                    }
                  },
                  amount ? {
                    type: 'div',
                    props: {
                      style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end' },
                      children: [
                        { type: 'span', props: { style: { fontSize: '32px', color: '#94a3b8', marginBottom: '8px' }, children: 'Amount' } },
                        { type: 'span', props: { style: { fontSize: '80px', color: '#38bdf8', fontWeight: 700, lineHeight: 1 }, children: amount } },
                        { type: 'span', props: { style: { fontSize: '36px', color: '#e0f2fe', fontWeight: 400, marginTop: '8px' }, children: 'USDC' } }
                      ]
                    }
                  } : null
                ].filter(Boolean)
              }
            },
            // Bottom
            {
              type: 'div',
              props: {
                style: { display: 'flex', justifyContent: 'center', width: '100%', borderTop: '2px solid rgba(255,255,255,0.1)', paddingTop: '32px' },
                children: [
                  walletText ? { type: 'span', props: { style: { fontSize: '28px', color: '#94a3b8', fontFamily: 'monospace' }, children: walletText } } : null
                ].filter(Boolean)
              }
            }
          ],
        },
      },
      {
        width: 1200,
        height: 630,
        fonts: [
          { name: 'Roboto', data: fontRegular, weight: 400, style: 'normal' },
          { name: 'Roboto', data: fontBold, weight: 700, style: 'normal' },
        ],
      }
    );

    const resvg = new Resvg(svg, {
      background: 'rgba(3, 7, 18, 1)',
      fitTo: { mode: 'width', value: 1200 },
    });
    
    const pngData = resvg.render();
    const pngBuffer = pngData.asPng();
    
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(pngBuffer);
  } catch (error) {
    console.error('OG Image generation error:', error);
    res.sendFile(path.join(__dirname, 'blinkFlow.jpg'));
  }
});

app.get('/api/deal/:id', (req, res) => {
  const { id } = req.params;
  const foundDeal = dealsData.find(d => d.id === id);
  const title = foundDeal ? foundDeal.title : (req.query.title || id);

  const protocol = req.hostname === 'localhost' ? 'http' : 'https';
  const baseUrl = `${protocol}://${req.get('host')}`;
  res.json({
    icon: `${baseUrl}/blinkFlow.jpg`,
    title: `Fund Escrow: ${title}`,
    description: "Deposit funds into the BlinkFlow escrow to start the deal.",
    label: "Fund Escrow",
    links: {
      actions: []
    }
  });
});



app.get('/sbt/:file', async (req, res) => {
  const { file } = req.params;
  const protocol = req.hostname === 'localhost' ? 'http' : 'https';
  const baseUrl = `${protocol}://${req.get('host')}`;
  const frontendUrl = process.env.FRONTEND_URL;
  
  res.setHeader('Cache-Control', 'public, max-age=300');
  
  if (file === 'collection.json') {
    const payload = {
      name: "BlinkFlow Reputation",
      description: "Soulbound reputation of BlinkFlow participants.",
      image: `${baseUrl}/blinkFlow.jpg`,
    };
    if (frontendUrl) {
      payload.external_url = frontendUrl;
    }
    return res.json(payload);
  }

  const isJson = file.endsWith('.json');
  const isPng = file.endsWith('.png');

  if (!isJson && !isPng) {
    return res.status(404).json({ error: "Not found" });
  }

  const wallet = file.slice(0, file.lastIndexOf('.'));
  
  try {
    new PublicKey(wallet);
  } catch (e) {
    return res.status(400).json({ error: "Invalid wallet address" });
  }

  let dealsCompleted = 0;
  let volumeUsdc = 0;
  let disputesWon = 0;
  let disputesLost = 0;
  let isCustomer = false;
  let isContractor = false;

  dealsData.forEach(d => {
    const asCustomer = d.customer === wallet;
    const asContractor = d.contractor === wallet;
    if (!asCustomer && !asContractor) return;
    
    if (asCustomer) isCustomer = true;
    if (asContractor) isContractor = true;

    if (d.status === 'completed') {
      dealsCompleted++;
      volumeUsdc += d.amount;
    }
    
    if (d.status === 'resolved_refunded') {
      if (asCustomer) disputesWon++;
      if (asContractor) disputesLost++;
    } else if (d.status === 'resolved_paid_out') {
      if (asCustomer) disputesLost++;
      if (asContractor) {
        disputesWon++;
        volumeUsdc += d.amount;
      }
    }
  });

  const roleStr = (isCustomer && isContractor) ? "Both" : (isCustomer ? "Customer" : (isContractor ? "Contractor" : ""));

  if (isJson) {
    const payload = {
      name: `BlinkFlow Reputation · ${wallet.slice(0,4)}…${wallet.slice(-4)}`,
      description: "Soulbound reputation of a BlinkFlow participant.",
      image: `${baseUrl}/sbt/${wallet}.png`,
      attributes: [
        { trait_type: "Deals completed", value: dealsCompleted },
        { trait_type: "Volume (USDC)", value: volumeUsdc },
        { trait_type: "Disputes won", value: disputesWon },
        { trait_type: "Disputes lost", value: disputesLost },
        { trait_type: "Role", value: roleStr }
      ]
    };
    if (frontendUrl) {
      payload.external_url = `${frontendUrl}/profile/${wallet}`;
    }
    return res.json(payload);
  }

  try {
    const svg = await satori(
      {
        type: 'div',
        props: {
          style: {
            height: '100%',
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            backgroundImage: 'linear-gradient(135deg, #0F172A 0%, #020617 100%)',
            padding: '80px',
            fontFamily: 'Roboto',
            color: '#f8fafc'
          },
          children: [
            {
              type: 'div',
              props: {
                style: { display: 'flex', alignItems: 'center', gap: '20px' },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: { width: '100px', height: '100px', borderRadius: '50%', overflow: 'hidden', display: 'flex', border: '2px solid rgba(255,255,255,0.15)' },
                      children: [{ type: 'img', props: { src: logoData, style: { width: '100%', height: '100%', objectFit: 'cover' } } }]
                    }
                  },
                  {
                    type: 'div',
                    props: {
                      style: { display: 'flex', flexDirection: 'column' },
                      children: [
                        { type: 'span', props: { style: { fontSize: '48px', fontWeight: 700, color: '#e9d5ff', letterSpacing: '2px' }, children: 'BlinkFlow Reputation' } },
                        { type: 'span', props: { style: { fontSize: '28px', color: '#94a3b8', fontFamily: 'monospace', marginTop: '8px' }, children: wallet } }
                      ]
                    }
                  }
                ]
              }
            },
            {
              type: 'div',
              props: {
                style: { display: 'flex', justifyContent: 'space-between', marginTop: '80px', padding: '0 20px' },
                children: [
                  {
                    type: 'div',
                    props: {
                      style: { display: 'flex', flexDirection: 'column' },
                      children: [
                        { type: 'span', props: { style: { fontSize: '28px', color: '#94a3b8', marginBottom: '12px' }, children: 'Deals Completed' } },
                        { type: 'span', props: { style: { fontSize: '72px', fontWeight: 700, color: '#f8fafc' }, children: dealsCompleted.toString() } }
                      ]
                    }
                  },
                  {
                    type: 'div',
                    props: {
                      style: { display: 'flex', flexDirection: 'column' },
                      children: [
                        { type: 'span', props: { style: { fontSize: '28px', color: '#94a3b8', marginBottom: '12px' }, children: 'Volume (USDC)' } },
                        { type: 'span', props: { style: { fontSize: '72px', fontWeight: 700, color: '#38bdf8' }, children: volumeUsdc.toString() } }
                      ]
                    }
                  },
                  {
                    type: 'div',
                    props: {
                      style: { display: 'flex', flexDirection: 'column' },
                      children: [
                        { type: 'span', props: { style: { fontSize: '28px', color: '#94a3b8', marginBottom: '12px' }, children: 'Disputes Won' } },
                        { type: 'span', props: { style: { fontSize: '72px', fontWeight: 700, color: '#4ade80' }, children: disputesWon.toString() } }
                      ]
                    }
                  },
                  {
                    type: 'div',
                    props: {
                      style: { display: 'flex', flexDirection: 'column' },
                      children: [
                        { type: 'span', props: { style: { fontSize: '28px', color: '#94a3b8', marginBottom: '12px' }, children: 'Disputes Lost' } },
                        { type: 'span', props: { style: { fontSize: '72px', fontWeight: 700, color: '#f87171' }, children: disputesLost.toString() } }
                      ]
                    }
                  }
                ]
              }
            }
          ]
        }
      },
      {
        width: 1200,
        height: 630,
        fonts: [
          { name: 'Roboto', data: fontRegular, weight: 400, style: 'normal' },
          { name: 'Roboto', data: fontBold, weight: 700, style: 'normal' },
        ],
      }
    );

    const resvg = new Resvg(svg, {
      background: 'rgba(3, 7, 18, 1)',
      fitTo: { mode: 'width', value: 1200 },
    });
    
    const pngBuffer = resvg.render().asPng();
    
    res.setHeader('Content-Type', 'image/png');
    res.send(pngBuffer);
  } catch (error) {
    console.error('SBT Image generation error:', error);
    res.sendFile(path.join(__dirname, 'blinkFlow.jpg'));
  }
});

const syncStore = new Map(); // id -> { id, deal, chain, updatedAt }
const appStore = new Map(); // dealId -> Array<{ wallet: string, note: string, createdAt: number }>
const SYNC_ID = /^[A-Za-z0-9_-]{1,40}$/;
const WALLET_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/; // base58 Solana address
const MAX_APPS_PER_DEAL = 25;

const DATA_DIR = process.env.DATA_DIR || (process.env.RAILWAY_ENVIRONMENT ? '/data' : path.join(__dirname, 'data'));
let persistEnabled = true;
try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
} catch (err) {
  persistEnabled = false;
  console.warn(`[persist] warning: failed to create data dir ${DATA_DIR}, running in memory-only mode:`, err.message);
}
const SYNC_FILE = path.join(DATA_DIR, 'sync-store.json');   // array of syncStore values
const APPS_FILE = path.join(DATA_DIR, 'applications.json'); // object { dealId: [applications] }

if (persistEnabled && fs.existsSync(SYNC_FILE)) {
  try {
    const raw = fs.readFileSync(SYNC_FILE, 'utf-8');
    const items = JSON.parse(raw);
    if (Array.isArray(items)) {
      for (const item of items) {
        if (item && item.id) {
          syncStore.set(item.id, item);
        }
      }
    }
  } catch (err) {
    console.warn(`[persist] warning: failed to parse ${SYNC_FILE}, starting empty:`, err.message);
  }
}

if (persistEnabled && fs.existsSync(APPS_FILE)) {
  try {
    const raw = fs.readFileSync(APPS_FILE, 'utf-8');
    const obj = JSON.parse(raw);
    if (obj && typeof obj === 'object') {
      for (const [dealId, apps] of Object.entries(obj)) {
        if (Array.isArray(apps)) {
          appStore.set(dealId, apps);
        }
      }
    }
  } catch (err) {
    console.warn(`[persist] warning: failed to parse ${APPS_FILE}, starting empty:`, err.message);
  }
}

console.log(`[persist] data dir: ${DATA_DIR}, deals: ${syncStore.size}, applications deals: ${appStore.size}`);
setSyncStore(syncStore);

let saveTimer = null;
function saveNow() {
  if (!persistEnabled) return;
  try {
    const syncData = JSON.stringify([...syncStore.values()], null, 2);
    const syncTmp = `${SYNC_FILE}.tmp`;
    fs.writeFileSync(syncTmp, syncData, 'utf-8');
    fs.renameSync(syncTmp, SYNC_FILE);

    const appObj = {};
    for (const [dealId, apps] of appStore.entries()) {
      appObj[dealId] = apps;
    }
    const appData = JSON.stringify(appObj, null, 2);
    const appTmp = `${APPS_FILE}.tmp`;
    fs.writeFileSync(appTmp, appData, 'utf-8');
    fs.renameSync(appTmp, APPS_FILE);
  } catch (err) {
    console.error('[persist] error saving data:', err.message);
  }
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveNow();
  }, 300);
}

app.get('/api/sync/deals', (req, res) => {
  res.json([...syncStore.values()]);
});

app.post('/api/sync/deals/:id', (req, res) => {
  const { id } = req.params;
  const { deal, chain } = req.body || {};
  if (!SYNC_ID.test(id) || !deal || typeof deal !== 'object' || !chain || typeof chain !== 'object' || deal.id !== id) {
    return res.status(400).json({ error: 'bad payload' });
  }
  if (!syncStore.has(id) && syncStore.size >= 500) return res.status(507).json({ error: 'store full' });

  const existing = syncStore.get(id);
  const oldRaw = Array.isArray(existing?.chain?.sigs) ? existing.chain.sigs : [];
  const oldSigs = new Set(
    oldRaw.map(s => (typeof s === 'string' ? s : s?.sig)).filter(Boolean)
  );
  const incomingRaw = Array.isArray(chain?.sigs) ? chain.sigs : [];
  const BASE58_SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;
  const newSigs = [];
  for (const item of incomingRaw) {
    const s = typeof item === 'string' ? item : item?.sig;
    if (typeof s === 'string' && BASE58_SIG_RE.test(s) && !oldSigs.has(s) && !newSigs.includes(s)) {
      newSigs.push(s);
      if (newSigs.length >= 10) break;
    }
  }

  syncStore.set(id, { id, deal, chain, updatedAt: Date.now() });
  scheduleSave();
  res.json({ ok: true });

  for (const sig of newSigs) {
    setImmediate(() => {
      processSignature(sig, { connection, syncStore }).catch(err => {
        console.error(`[sync-events] error processing signature ${sig}:`, err?.message || err);
      });
    });
  }
});

app.get('/api/sync/deals/:id/applications', (req, res) => {
  const { id } = req.params;
  if (!SYNC_ID.test(id)) return res.status(400).json({ error: 'invalid deal id' });
  const apps = appStore.get(id) || [];
  const sorted = [...apps].sort((a, b) => a.createdAt - b.createdAt);
  res.json(sorted);
});

app.post('/api/sync/deals/:id/applications', (req, res) => {
  const { id } = req.params;
  if (!SYNC_ID.test(id)) return res.status(400).json({ error: 'invalid deal id' });
  const stored = syncStore.get(id);
  if (!stored) return res.status(404).json({ error: 'deal not found' });

  const { wallet, note } = req.body || {};
  if (typeof wallet !== 'string' || !WALLET_RE.test(wallet)) {
    return res.status(400).json({ error: 'invalid wallet' });
  }

  const customerWallet = stored.chain?.customer || stored.deal?.chain?.customer || stored.deal?.customer;
  if (customerWallet && wallet === customerWallet) {
    return res.status(400).json({ error: 'customer cannot apply to own deal' });
  }

  const safeNote = typeof note === 'string' ? note.trim().slice(0, 140) : '';

  let apps = appStore.get(id);
  if (!apps) {
    apps = [];
    appStore.set(id, apps);
  }

  const existing = apps.find(a => a.wallet === wallet);
  if (existing) {
    existing.note = safeNote;
    scheduleSave();
    console.log(`[apps] updated application for deal ${id}`);
    return res.json({ ok: true });
  }

  if (apps.length >= MAX_APPS_PER_DEAL) {
    return res.status(429).json({ error: 'too many applications' });
  }

  apps.push({ wallet, note: safeNote, createdAt: Date.now() });
  scheduleSave();
  console.log(`[apps] added application for deal ${id}`);
  res.json({ ok: true });
});

app.post('/api/sync/deals/:id/applications/withdraw', (req, res) => {
  const { id } = req.params;
  if (!SYNC_ID.test(id)) return res.status(400).json({ error: 'invalid deal id' });

  const { wallet } = req.body || {};
  if (typeof wallet !== 'string' || !WALLET_RE.test(wallet)) {
    return res.status(400).json({ error: 'invalid wallet' });
  }

  const apps = appStore.get(id);
  if (apps) {
    const idx = apps.findIndex(a => a.wallet === wallet);
    if (idx !== -1) {
      apps.splice(idx, 1);
      scheduleSave();
      console.log(`[apps] withdrawn application for deal ${id}`);
    }
  }

  res.json({ ok: true });
});

// Telegram wallet link routes (BF-55)
app.post('/api/tg/link/start', (req, res) => {
  const { wallet } = req.body || {};
  if (!wallet || typeof wallet !== 'string' || !WALLET_RE.test(wallet)) {
    return res.status(400).json({ error: 'Invalid wallet address' });
  }
  const { nonce, message } = createNonce(wallet);
  console.log(`[tg-link] start for ${shortWallet(wallet)}`);
  res.json({ nonce, message });
});

app.post('/api/tg/link/confirm', (req, res) => {
  const { wallet, nonce, signature } = req.body || {};
  if (!wallet || !nonce || !signature || typeof wallet !== 'string' || !WALLET_RE.test(wallet)) {
    return res.status(400).json({ error: 'Missing wallet, nonce, or signature' });
  }
  const entry = consumeNonce(nonce, wallet);
  if (!entry) return res.status(400).json({ error: 'Invalid or expired nonce' });
  if (!verifySignature(wallet, entry.message, signature)) {
    return res.status(400).json({ error: 'Invalid signature' });
  }
  const code = createLinkCode(wallet);
  console.log(`[tg-link] confirmed for ${shortWallet(wallet)}`);
  res.json({ code });
});

// Helius raw webhook route (BF-56)
app.post('/api/helius/webhook', (req, res) => {
  const authHeader = req.headers['authorization'];
  const expectedAuth = process.env.HELIUS_WEBHOOK_AUTH;
  if (!expectedAuth) {
    console.warn('[helius] HELIUS_WEBHOOK_AUTH env var not set');
    return res.status(503).json({ error: 'service unavailable' });
  }
  if (!authHeader) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  const a = Buffer.from(authHeader, 'utf-8');
  const b = Buffer.from(expectedAuth, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  const batch = Array.isArray(req.body) ? req.body : (req.body ? [req.body] : []);
  res.status(200).json({ ok: true });

  setImmediate(() => {
    processWebhookBatch(batch, { connection, syncStore }).catch(err => {
      console.error('[helius] error processing webhook batch:', err.message);
    });
  });
});

app.options('*', cors(corsOptions));

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`BlinkFlow mock action server running on port ${PORT}`);
});
