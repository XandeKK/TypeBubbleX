import type {
  AiModelArtifactSpec,
  AiModelCatalogEntry,
} from '../../../shared/types/models.ts';
import type { CleaningModelCatalogEntry } from '../../../shared/types/phase7a.ts';
import { CLEANING_MODEL_CATALOG } from '../cleaning/modelCatalog.ts';

export const YOLO_LOCAL_MODEL_ID = 'yolo-configured-local';

const MANGA_OCR_SHARED_VOCAB: AiModelArtifactSpec = {
  role: 'vocab',
  label: 'WordPiece Vocabulary',
  storageSubDir: 'manga-ocr',
  fileName: 'vocab.txt',
  downloadUrl:
    'https://huggingface.co/mayocream/manga-ocr-onnx/resolve/24b12778d85800835e2ca409236de281b8ab7b9f/vocab.txt',
  sizeBytes: 30_216,
  sha256: '5cb5c5586d98a2f331d9f8828e4586479b0611bfba5d8c3b6dadffc84d6a36a3',
  sharedArtifact: true,
};

function adaptCleaningEntry(entry: CleaningModelCatalogEntry): AiModelCatalogEntry {
  return {
    id: entry.id,
    name: entry.name,
    category: 'image_cleaning',
    provider: 'cleaning_onnx',
    task: entry.kind === 'detector' ? 'cleaning_detector' : 'cleaning_inpainter',
    version: entry.version,
    repoId: entry.repoId,
    revision: entry.revision,
    repoUrl: entry.repoUrl,
    license: entry.license,
    upstreamNotice: entry.upstreamNotice,
    architecture: entry.architecture,
    inputSpec: entry.inputSpec,
    description: entry.description,
    recommended: entry.recommended,
    isDownloadable: true,
    artifacts: [
      {
        role: 'onnx_model',
        label: entry.kind === 'detector' ? 'Detector ONNX' : 'Inpainter ONNX',
        storageSubDir: 'cleaning',
        fileName: entry.fileName,
        downloadUrl: entry.downloadUrl,
        sizeBytes: entry.sizeBytes,
        sha256: entry.sha256,
      },
    ],
    totalSizeBytes: entry.sizeBytes,
  };
}

const OCR_MODEL_CATALOG: AiModelCatalogEntry[] = [
  // ---------------------------------------------------------------------------
  // MANGA OCR (JAPANESE MANGA VISION ENCODER-DECODER, NODE.JS ONNX RUNTIME)
  // ---------------------------------------------------------------------------
  {
    id: 'manga-ocr-int8',
    name: 'Manga OCR Base (INT8 Quantized)',
    category: 'ocr',
    provider: 'manga_ocr_onnx',
    task: 'manga_ocr',
    version: 'manga-ocr-base-int8',
    repoId: 'onnx-community/manga-ocr-base-ONNX',
    revision: 'f9023406bb2f6b17df67bc4a327c56ecd20611f0',
    repoUrl: 'https://huggingface.co/onnx-community/manga-ocr-base-ONNX',
    license: 'Apache-2.0',
    upstreamNotice:
      'INT8 ONNX export of kha-white/manga-ocr-base by onnx-community paired with WordPiece vocab.txt from mayocream/manga-ocr-onnx. Licensed under Apache-2.0.',
    architecture: 'ViT Encoder + BERT Decoder (INT8 quantized, autoregressive)',
    inputSpec:
      'encoder: pixel_values float32[1,3,224,224] (-1..1); decoder: input_ids int64[1,seq], encoder_hidden_states float32',
    description:
      'Compact (~111.2 MB total) Japanese manga OCR bundle supporting vertical & horizontal text, furigana, and stylized dialogue fonts. Recommended default for CPU inference.',
    recommended: true,
    languages: ['ja'],
    isDownloadable: true,
    artifacts: [
      {
        role: 'encoder_onnx',
        label: 'Encoder ONNX (INT8)',
        storageSubDir: 'manga-ocr',
        fileName: 'encoder_model_int8.onnx',
        downloadUrl:
          'https://huggingface.co/onnx-community/manga-ocr-base-ONNX/resolve/f9023406bb2f6b17df67bc4a327c56ecd20611f0/onnx/encoder_model_int8.onnx',
        sizeBytes: 86_967_767,
        sha256: 'ddd1af56963093795705fa38da6ce7e6567d1658e7c7359db7e13fcd37dbf279',
      },
      {
        role: 'decoder_onnx',
        label: 'Decoder ONNX (INT8)',
        storageSubDir: 'manga-ocr',
        fileName: 'decoder_model_int8.onnx',
        downloadUrl:
          'https://huggingface.co/onnx-community/manga-ocr-base-ONNX/resolve/f9023406bb2f6b17df67bc4a327c56ecd20611f0/onnx/decoder_model_int8.onnx',
        sizeBytes: 29_627_936,
        sha256: '2e7177d2b0a59f1c612b694ed70c13971bee765cc2b2bc7bc9376e4753652f27',
      },
      MANGA_OCR_SHARED_VOCAB,
    ],
    totalSizeBytes: 86_967_767 + 29_627_936 + 30_216,
  },
  {
    id: 'manga-ocr-fp32',
    name: 'Manga OCR Base (FP32 Full Precision)',
    category: 'ocr',
    provider: 'manga_ocr_onnx',
    task: 'manga_ocr',
    version: 'manga-ocr-base-fp32',
    repoId: 'mayocream/manga-ocr-onnx',
    revision: '24b12778d85800835e2ca409236de281b8ab7b9f',
    repoUrl: 'https://huggingface.co/mayocream/manga-ocr-onnx',
    license: 'Apache-2.0',
    upstreamNotice:
      'FP32 ONNX export of kha-white/manga-ocr-base by mayocream. Licensed under Apache-2.0.',
    architecture: 'ViT Encoder + BERT Decoder (FP32 full precision)',
    inputSpec:
      'encoder: pixel_values float32[1,3,224,224] (-1..1); decoder: input_ids int64[1,seq], encoder_hidden_states float32',
    description:
      'Full-precision (~439.6 MB total) Japanese manga OCR bundle for maximum recognition fidelity on noisy scans, complex kanji, or GPU-accelerated systems.',
    recommended: false,
    languages: ['ja'],
    isDownloadable: true,
    artifacts: [
      {
        role: 'encoder_onnx',
        label: 'Encoder ONNX (FP32)',
        storageSubDir: 'manga-ocr',
        fileName: 'encoder_model.onnx',
        downloadUrl:
          'https://huggingface.co/mayocream/manga-ocr-onnx/resolve/24b12778d85800835e2ca409236de281b8ab7b9f/encoder_model.onnx',
        sizeBytes: 343_454_249,
        sha256: '15fa8155fe9bc1a7d25d9bb353debaa4def033d0174e907dbd2dd6d995def85f',
      },
      {
        role: 'decoder_onnx',
        label: 'Decoder ONNX (FP32)',
        storageSubDir: 'manga-ocr',
        fileName: 'decoder_model.onnx',
        downloadUrl:
          'https://huggingface.co/mayocream/manga-ocr-onnx/resolve/24b12778d85800835e2ca409236de281b8ab7b9f/decoder_model.onnx',
        sizeBytes: 117_480_262,
        sha256: 'ef7765261e9d1cdc34d89356986c2bbc2a082897f753a89605ae80fdfa61f5e8',
      },
      MANGA_OCR_SHARED_VOCAB,
    ],
    totalSizeBytes: 343_454_249 + 117_480_262 + 30_216,
  },

  // ---------------------------------------------------------------------------
  // PADDLEOCR — TEXT LINE DETECTION COMPONENTS (DBNet ONNX)
  // ---------------------------------------------------------------------------
  {
    id: 'paddleocr-det-v3-mobile',
    name: 'PaddleOCR Text Detection (PP-OCRv3 Mobile)',
    category: 'ocr',
    provider: 'paddle_ocr_onnx',
    task: 'paddle_ocr_det',
    version: 'pp-ocrv3-det-mobile',
    repoId: 'monkt/paddleocr-onnx',
    revision: '7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65',
    repoUrl: 'https://huggingface.co/monkt/paddleocr-onnx',
    license: 'Apache-2.0',
    upstreamNotice:
      'ONNX export of PaddleOCR PP-OCRv3 DBNet mobile detector hosted by monkt/paddleocr-onnx. Licensed under Apache-2.0.',
    architecture: 'DBNet Mobile (PP-OCRv3, dynamic H×W)',
    inputSpec: 'x: float32[1,3,H,W] (BGR ImageNet normalized) -> prob map [1,1,H,W]',
    description:
      'Ultra-fast (~2.3 MB) line detector for splitting multi-line speech bubbles into ordered text lines before PaddleOCR recognition.',
    recommended: true,
    languages: ['zh', 'ja', 'ko', 'en', 'latin'],
    isDownloadable: true,
    artifacts: [
      {
        role: 'det_onnx',
        label: 'Detection ONNX (v3)',
        storageSubDir: 'paddleocr/det',
        fileName: 'ppocr_v3_det.onnx',
        downloadUrl:
          'https://huggingface.co/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/detection/v3/det.onnx',
        sizeBytes: 2_429_873,
        sha256: 'ee40e80071ba3a320d4efda75f3e22047a7d049e9bf7bcaaf9daea23fc21b935',
      },
    ],
    totalSizeBytes: 2_429_873,
  },
  {
    id: 'paddleocr-det-v5-server',
    name: 'PaddleOCR Text Detection (PP-OCRv5 Server)',
    category: 'ocr',
    provider: 'paddle_ocr_onnx',
    task: 'paddle_ocr_det',
    version: 'pp-ocrv5-det-server',
    repoId: 'monkt/paddleocr-onnx',
    revision: '7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65',
    repoUrl: 'https://huggingface.co/monkt/paddleocr-onnx',
    license: 'Apache-2.0',
    upstreamNotice:
      'ONNX export of PaddleOCR PP-OCRv5 DBNet server detector hosted by monkt/paddleocr-onnx. Licensed under Apache-2.0.',
    architecture: 'DBNet Server (PP-OCRv5, dynamic H×W)',
    inputSpec: 'x: float32[1,3,H,W] (BGR ImageNet normalized) -> prob map [1,1,H,W]',
    description:
      'Higher-accuracy (~84.0 MB) server-grade text line detector for dense multi-line dialogue, vertical columns, and low-contrast typography.',
    recommended: false,
    languages: ['zh', 'ja', 'ko', 'en', 'latin'],
    isDownloadable: true,
    artifacts: [
      {
        role: 'det_onnx',
        label: 'Detection ONNX (v5)',
        storageSubDir: 'paddleocr/det',
        fileName: 'ppocr_v5_det.onnx',
        downloadUrl:
          'https://huggingface.co/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/detection/v5/det.onnx',
        sizeBytes: 88_030_804,
        sha256: '61824840edf6e74581898930b8091b1b2318f4b2705a2e8a40ad3de7ac480133',
      },
    ],
    totalSizeBytes: 88_030_804,
  },

  // ---------------------------------------------------------------------------
  // PADDLEOCR — TEXT RECOGNITION + MATCHED DICTIONARY COMPONENTS (PP-OCRv5)
  // ---------------------------------------------------------------------------
  {
    id: 'paddleocr-rec-v5-zh-ja',
    name: 'PaddleOCR Recognition — Chinese & Japanese (PP-OCRv5)',
    category: 'ocr',
    provider: 'paddle_ocr_onnx',
    task: 'paddle_ocr_rec',
    version: 'pp-ocrv5-rec-zh',
    repoId: 'monkt/paddleocr-onnx',
    revision: '7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65',
    repoUrl: 'https://huggingface.co/monkt/paddleocr-onnx',
    license: 'Apache-2.0',
    upstreamNotice:
      'ONNX export of PaddleOCR PP-OCRv5 multilingual CJK recognizer + matched 18,383-token CTC dictionary hosted by monkt/paddleocr-onnx. Licensed under Apache-2.0.',
    architecture: 'SVTR / PP-OCRv5 CTC Recognizer (H=48, 18,385 classes)',
    inputSpec: 'x: float32[1,3,48,W] (BGR -1..1) -> CTC logits [1,T,18385] + dict (18,383 chars)',
    description:
      'Server-grade (~80.6 MB) PP-OCRv5 recognition bundle covering Simplified/Traditional Chinese, Japanese kana/kanji, and English alphanumerics with matched dictionary.',
    recommended: true,
    languages: ['zh', 'ja', 'en'],
    isDownloadable: true,
    artifacts: [
      {
        role: 'rec_onnx',
        label: 'Recognition ONNX (zh/ja)',
        storageSubDir: 'paddleocr/rec',
        fileName: 'ppocr_v5_zh_rec.onnx',
        downloadUrl:
          'https://huggingface.co/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/languages/chinese/rec.onnx',
        sizeBytes: 84_468_836,
        sha256: '26fa4f47060f58e25962b9af6beaee05c8182b90e026c4ecc6db165d9dfdc38a',
      },
      {
        role: 'dict',
        label: 'Character Dictionary (zh/ja)',
        storageSubDir: 'paddleocr/rec',
        fileName: 'ppocr_v5_zh_dict.txt',
        downloadUrl:
          'https://huggingface.co/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/languages/chinese/dict.txt',
        sizeBytes: 74_012,
        sha256: 'd1979e9f794c464c0d2e0b70a7fe14dd978e9dc644c0e71f14158cdf8342af1b',
      },
    ],
    totalSizeBytes: 84_468_836 + 74_012,
  },
  {
    id: 'paddleocr-rec-v5-en',
    name: 'PaddleOCR Recognition — English (PP-OCRv5)',
    category: 'ocr',
    provider: 'paddle_ocr_onnx',
    task: 'paddle_ocr_rec',
    version: 'pp-ocrv5-rec-en',
    repoId: 'monkt/paddleocr-onnx',
    revision: '7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65',
    repoUrl: 'https://huggingface.co/monkt/paddleocr-onnx',
    license: 'Apache-2.0',
    upstreamNotice:
      'ONNX export of PaddleOCR PP-OCRv5 English recognizer + matched 436-token CTC dictionary hosted by monkt/paddleocr-onnx. Licensed under Apache-2.0.',
    architecture: 'SVTR / PP-OCRv5 CTC Recognizer (H=48, 438 classes)',
    inputSpec: 'x: float32[1,3,48,W] (BGR -1..1) -> CTC logits [1,T,438] + dict (436 chars)',
    description:
      'Lightweight (~7.5 MB) PP-OCRv5 English recognition model + matched character dictionary for Western comics and English scanlation QA.',
    recommended: false,
    languages: ['en'],
    isDownloadable: true,
    artifacts: [
      {
        role: 'rec_onnx',
        label: 'Recognition ONNX (en)',
        storageSubDir: 'paddleocr/rec',
        fileName: 'ppocr_v5_en_rec.onnx',
        downloadUrl:
          'https://huggingface.co/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/languages/english/rec.onnx',
        sizeBytes: 7_830_888,
        sha256: '4e16deb22c4da6468bdca539b2cd3c8687825538b67109177c47d359ab994cd7',
      },
      {
        role: 'dict',
        label: 'Character Dictionary (en)',
        storageSubDir: 'paddleocr/rec',
        fileName: 'ppocr_v5_en_dict.txt',
        downloadUrl:
          'https://huggingface.co/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/languages/english/dict.txt',
        sizeBytes: 1_416,
        sha256: 'e025a66d31f327ba0c232e03f407ae8d105e1e709e7ccb3f408aa778c24e70d6',
      },
    ],
    totalSizeBytes: 7_830_888 + 1_416,
  },
  {
    id: 'paddleocr-rec-v5-ko',
    name: 'PaddleOCR Recognition — Korean (PP-OCRv5)',
    category: 'ocr',
    provider: 'paddle_ocr_onnx',
    task: 'paddle_ocr_rec',
    version: 'pp-ocrv5-rec-ko',
    repoId: 'monkt/paddleocr-onnx',
    revision: '7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65',
    repoUrl: 'https://huggingface.co/monkt/paddleocr-onnx',
    license: 'Apache-2.0',
    upstreamNotice:
      'ONNX export of PaddleOCR PP-OCRv5 Korean recognizer + matched 11,945-token CTC dictionary hosted by monkt/paddleocr-onnx. Licensed under Apache-2.0.',
    architecture: 'SVTR / PP-OCRv5 CTC Recognizer (H=48, 11,947 classes)',
    inputSpec: 'x: float32[1,3,48,W] (BGR -1..1) -> CTC logits [1,T,11947] + dict (11,945 chars)',
    description:
      'Dedicated (~12.8 MB) Korean Hangul + alphanumeric recognition bundle tailored for manhwa and webtoon chapters.',
    recommended: false,
    languages: ['ko'],
    isDownloadable: true,
    artifacts: [
      {
        role: 'rec_onnx',
        label: 'Recognition ONNX (ko)',
        storageSubDir: 'paddleocr/rec',
        fileName: 'ppocr_v5_ko_rec.onnx',
        downloadUrl:
          'https://huggingface.co/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/languages/korean/rec.onnx',
        sizeBytes: 13_401_252,
        sha256: '322f140154c820fcb83c3d24cfe42c9ec70dd1a1834163306a7338136e4f1eaa',
      },
      {
        role: 'dict',
        label: 'Character Dictionary (ko)',
        storageSubDir: 'paddleocr/rec',
        fileName: 'ppocr_v5_ko_dict.txt',
        downloadUrl:
          'https://huggingface.co/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/languages/korean/dict.txt',
        sizeBytes: 47_451,
        sha256: 'a88071c68c01707489baa79ebe0405b7beb5cca229f4fc94cc3ef992328802d7',
      },
    ],
    totalSizeBytes: 13_401_252 + 47_451,
  },
  {
    id: 'paddleocr-rec-v5-latin',
    name: 'PaddleOCR Recognition — Latin / European (PP-OCRv5)',
    category: 'ocr',
    provider: 'paddle_ocr_onnx',
    task: 'paddle_ocr_rec',
    version: 'pp-ocrv5-rec-latin',
    repoId: 'monkt/paddleocr-onnx',
    revision: '7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65',
    repoUrl: 'https://huggingface.co/monkt/paddleocr-onnx',
    license: 'Apache-2.0',
    upstreamNotice:
      'ONNX export of PaddleOCR PP-OCRv5 Latin multilingual recognizer + matched 502-token CTC dictionary hosted by monkt/paddleocr-onnx. Licensed under Apache-2.0.',
    architecture: 'SVTR / PP-OCRv5 CTC Recognizer (H=48, 504 classes)',
    inputSpec: 'x: float32[1,3,48,W] (BGR -1..1) -> CTC logits [1,T,504] + dict (502 chars)',
    description:
      'Compact (~7.5 MB) Latin-script recognition bundle supporting accented characters across French, Spanish, Portuguese, German, Italian, and English comics.',
    recommended: false,
    languages: ['fr', 'es', 'pt', 'de', 'it', 'en'],
    isDownloadable: true,
    artifacts: [
      {
        role: 'rec_onnx',
        label: 'Recognition ONNX (latin)',
        storageSubDir: 'paddleocr/rec',
        fileName: 'ppocr_v5_latin_rec.onnx',
        downloadUrl:
          'https://huggingface.co/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/languages/latin/rec.onnx',
        sizeBytes: 7_862_832,
        sha256: '614ffc2d6d3902d360fad7f1b0dd455ee45e877069d14c4e51a99dc4ef144409',
      },
      {
        role: 'dict',
        label: 'Character Dictionary (latin)',
        storageSubDir: 'paddleocr/rec',
        fileName: 'ppocr_v5_latin_dict.txt',
        downloadUrl:
          'https://huggingface.co/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/languages/latin/dict.txt',
        sizeBytes: 1_634,
        sha256: '3c0a8a79b612653c25f765271714f71281e4e955962c153e272b7b8c1d2b13ff',
      },
    ],
    totalSizeBytes: 7_862_832 + 1_634,
  },
];

export const YOLO_LOCAL_CATALOG_ENTRY: AiModelCatalogEntry = {
  id: YOLO_LOCAL_MODEL_ID,
  name: 'Configured YOLO Bubble & Text Detector (Local ONNX)',
  category: 'object_detection',
  provider: 'yolo_onnx',
  task: 'yolo_detector',
  version: 'local-custom',
  repoId: 'local-user-configured',
  revision: 'local',
  repoUrl: '',
  license: 'User-provided / Custom trained weights',
  upstreamNotice:
    'Preserves your existing Phase 5 YOLO ONNX configuration. Place trained YOLO26 or YOLO11 .onnx weights under data/models/ and configure the path in Detection Settings.',
  architecture: 'YOLO26 end-to-end [1,N,6] or YOLO11/v8 [1,4+C,anchors] (ONNX)',
  inputSpec: 'images: float32[1,3,640,640] (RGB 0..1 letterbox)',
  description:
    'Local YOLO ONNX detector used by Phase 5 Text Region Detection. TypeBubbleX does not auto-download unverified YOLO weights — train custom weights with docs/YOLO_CUSTOM_TRAINING_GUIDE.md.',
  recommended: false,
  isDownloadable: false,
  isLocalConfigured: true,
  docsPath: 'docs/YOLO_CUSTOM_TRAINING_GUIDE.md',
  artifacts: [],
  totalSizeBytes: 0,
};

export function getUnifiedModelCatalog(): AiModelCatalogEntry[] {
  return [
    ...CLEANING_MODEL_CATALOG.map(adaptCleaningEntry),
    ...OCR_MODEL_CATALOG,
    YOLO_LOCAL_CATALOG_ENTRY,
  ];
}

export function findUnifiedCatalogModelById(modelId: string): AiModelCatalogEntry | null {
  return getUnifiedModelCatalog().find((entry) => entry.id === modelId) ?? null;
}
