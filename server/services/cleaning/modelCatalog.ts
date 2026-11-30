import type { CleaningModelCatalogEntry } from '../../../shared/types/phase7a.ts';

/**
 * Curated, allowlisted catalog of ONNX models for the TypeBubbleX Phase 7A
 * Node.js Native AI Cleaning Engine.
 *
 * Every model entry records the exact upstream HuggingFace repository, commit SHA,
 * filename, byte size, LFS SHA-256 digest, and declared license verified directly
 * against the upstream repository tree.
 *
 * TypeBubbleX NEVER auto-downloads models on startup — downloads occur only when
 * explicitly initiated by the user through the Model Manager.
 */
export const ALLOWED_MODEL_DOWNLOAD_HOSTS = new Set<string>([
  'huggingface.co',
  'hf.co',
  'cas-bridge.xethub.hf.co',
  'cdn-lfs.huggingface.co',
  'cdn-lfs-us-1.huggingface.co',
  'cdn-lfs-eu-1.huggingface.co',
  'cdn-lfs.hf.co',
  'cdn-lfs-us-1.hf.co',
  'cdn-lfs-eu-1.hf.co',
]);

export const KOHARU_RFDETR_SEG_MODEL_ID = 'koharu-rfdetr-seg-2xl-onnx';

export const CLEANING_MODEL_CATALOG: CleaningModelCatalogEntry[] = [
  // ---------------------------------------------------------------------------
  // INSTANCE SEGMENTATION DETECTOR (DEFAULT) — KOHARU RF-DETR SEG 2XL ONNX
  // ---------------------------------------------------------------------------
  {
    id: KOHARU_RFDETR_SEG_MODEL_ID,
    name: 'Koharu RF-DETR Seg 2XL (Instance Segmentation)',
    kind: 'detector',
    capability: 'instance_segmentation',
    supportedClasses: ['text', 'onomatopoeia', 'bubble', 'panel'],
    version: 'rfdetr-seg-2xl-1152-fp32',
    repoId: 'ShiniShiho/koharu-layout-rfdetr-seg-2xl-1152-onnx',
    revision: 'bfbbd4e5ab34a50459865074fa044da496cebb57',
    fileName: 'rfdetr-seg-2xlarge.onnx',
    repoUrl: 'https://huggingface.co/ShiniShiho/koharu-layout-rfdetr-seg-2xl-1152-onnx',
    downloadUrl:
      'https://huggingface.co/ShiniShiho/koharu-layout-rfdetr-seg-2xl-1152-onnx/resolve/bfbbd4e5ab34a50459865074fa044da496cebb57/rfdetr-seg-2xlarge.onnx',
    sizeBytes: 148_442_003,
    sha256: '7cc10d4316371946b8441da3512261a8e148b129abcdb0ea6235ed1d1d06d351',
    license: 'other',
    upstreamNotice:
      'ONNX export by ShiniShiho of Koharu RF-DETR Seg 2XL (1152×1152, opset 17). RF-DETR code is Apache-2.0; weights are fine-tuned on Manga109 under academic-use terms — review upstream license before commercial redistribution.',
    architecture: 'RF-DETR Seg 2XL (Instance Segmentation, FP32, 1152×1152)',
    inputSpec:
      'input: float32[1,3,1152,1152] (RGB ImageNet-norm) → dets[1,300,4], labels[1,300,5], masks[1,300,288,288]',
    recommended: true,
    description:
      'Default (~141.6 MB) instance segmentation model outputting pixel-accurate irregular masks and boxes for text (0), onomatopoeia (1), bubble (2), and panel (3). Follows exact text & SFX contours instead of rectangular boxes.',
  },

  // ---------------------------------------------------------------------------
  // ALTERNATIVE BOUNDING-BOX DETECTORS (RT-DETR-v2)
  // ---------------------------------------------------------------------------
  {
    id: 'comic-text-bubble-detector-v4-s-int8',
    name: 'Comic Text & Bubble Detector v4-S (INT8, Bounding Boxes)',
    kind: 'detector',
    capability: 'bounding_box',
    supportedClasses: ['bubble', 'text_bubble', 'text_free'],
    version: 'v4-s-int8',
    repoId: 'ogkalu/comic-text-and-bubble-detector',
    revision: '16e8a622f91fabc6b5b65c96d32d1183f8843546',
    fileName: 'detector-v4-s_int8.onnx',
    repoUrl: 'https://huggingface.co/ogkalu/comic-text-and-bubble-detector',
    downloadUrl:
      'https://huggingface.co/ogkalu/comic-text-and-bubble-detector/resolve/16e8a622f91fabc6b5b65c96d32d1183f8843546/detector-v4-s_int8.onnx',
    sizeBytes: 11_120_765,
    sha256: '5fe9e4f576e49d4e7e8b0e029d6d3cdc252abd4694113e1cae120e62c931ea79',
    license: 'Apache-2.0',
    upstreamNotice:
      'Upstream model by ogkalu (RT-DETR-v2 fine-tuned on ~11k manga, webtoon, manhua, and comic pages). Licensed under Apache-2.0.',
    architecture: 'RT-DETR-v2 (Bounding Box Detection, INT8 quantized compact variant)',
    inputSpec: 'images: float32[N,3,640,640] (0..1), orig_target_sizes: int64[N,2] ([W,H])',
    recommended: false,
    description:
      'Fast, lightweight (~10.6 MB) bounding-box alternative distinguishing bubble (0), text_bubble (1), and text_free (2). Ideal lightweight option on low-RAM CPU systems.',
  },
  {
    id: 'comic-text-bubble-detector-int8',
    name: 'Comic Text & Bubble Detector (INT8 Standard, Bounding Boxes)',
    kind: 'detector',
    capability: 'bounding_box',
    supportedClasses: ['bubble', 'text_bubble', 'text_free'],
    version: 'int8',
    repoId: 'ogkalu/comic-text-and-bubble-detector',
    revision: '16e8a622f91fabc6b5b65c96d32d1183f8843546',
    fileName: 'detector_int8.onnx',
    repoUrl: 'https://huggingface.co/ogkalu/comic-text-and-bubble-detector',
    downloadUrl:
      'https://huggingface.co/ogkalu/comic-text-and-bubble-detector/resolve/16e8a622f91fabc6b5b65c96d32d1183f8843546/detector_int8.onnx',
    sizeBytes: 43_838_857,
    sha256: 'b5022ad46416b6fe4f88b0cc082cfd2ff5b1cfc624088c2f19879485493f5913',
    license: 'Apache-2.0',
    upstreamNotice:
      'Upstream model by ogkalu (RT-DETR-v2 r50vd INT8). Licensed under Apache-2.0.',
    architecture: 'RT-DETR-v2 r50vd (Bounding Box Detection, INT8 quantized)',
    inputSpec: 'images: float32[N,3,640,640] (0..1), orig_target_sizes: int64[N,2] ([W,H])',
    recommended: false,
    description:
      'Higher-capacity (~41.8 MB) INT8 r50vd bounding-box detector balancing higher recall on complex pages with quantized CPU efficiency.',
  },
  {
    id: 'comic-text-bubble-detector-fp32',
    name: 'Comic Text & Bubble Detector (FP32 Full, Bounding Boxes)',
    kind: 'detector',
    capability: 'bounding_box',
    supportedClasses: ['bubble', 'text_bubble', 'text_free'],
    version: 'fp32',
    repoId: 'ogkalu/comic-text-and-bubble-detector',
    revision: '16e8a622f91fabc6b5b65c96d32d1183f8843546',
    fileName: 'detector.onnx',
    repoUrl: 'https://huggingface.co/ogkalu/comic-text-and-bubble-detector',
    downloadUrl:
      'https://huggingface.co/ogkalu/comic-text-and-bubble-detector/resolve/16e8a622f91fabc6b5b65c96d32d1183f8843546/detector.onnx',
    sizeBytes: 168_481_531,
    sha256: '065744e91c0594ad8663aa8b870ce3fb27222942eded5a3cc388ce23421bd195',
    license: 'Apache-2.0',
    upstreamNotice:
      'Upstream model by ogkalu (RT-DETR-v2 r50vd FP32). Licensed under Apache-2.0.',
    architecture: 'RT-DETR-v2 r50vd (Bounding Box Detection, FP32)',
    inputSpec: 'images: float32[N,3,640,640] (0..1), orig_target_sizes: int64[N,2] ([W,H])',
    recommended: false,
    description:
      'Full-precision (~160.7 MB) FP32 bounding-box detector alternative for dense screentones or GPU-accelerated systems.',
  },

  // ---------------------------------------------------------------------------
  // MANGA / COMIC INPAINTING MODELS
  // ---------------------------------------------------------------------------
  {
    id: 'lama-manga-onnx',
    name: 'LaMa Manga Inpainting (ONNX)',
    kind: 'inpainter',
    version: 'anime-manga-big-lama-onnx',
    repoId: 'mayocream/lama-manga-onnx',
    revision: 'b55497aadbfcb9740e1ed16f008268d71b4f3f79',
    fileName: 'lama-manga.onnx',
    repoUrl: 'https://huggingface.co/mayocream/lama-manga-onnx',
    downloadUrl:
      'https://huggingface.co/mayocream/lama-manga-onnx/resolve/b55497aadbfcb9740e1ed16f008268d71b4f3f79/lama-manga.onnx',
    sizeBytes: 207_482_644,
    sha256: '4512adab295ee5a5e02ccd1bdf8d45dccbac88309d9cff1532ffd5de876f02a4',
    license: 'Apache-2.0',
    upstreamNotice:
      'ONNX export by mayocream of dreMaz/AnimeMangaInpainting (Big-LaMa FFCResNetGenerator based on advimman/lama & FourierUnitJIT). Declared Apache-2.0; verify upstream checkpoint terms before redistribution.',
    architecture: 'Big-LaMa FFCResNetGenerator (FP32, fixed 512x512 tiled)',
    inputSpec: 'image: float32[1,3,512,512] (0..1), mask: float32[1,1,512,512] (0/1)',
    recommended: true,
    description:
      'Primary quality candidate (~197.9 MB). Fine-tuned on anime & manga artwork; excels at screentones, gradients, line art, and complex illustrated backgrounds via tiled context blending.',
  },
  {
    id: 'aot-inpainting-onnx',
    name: 'AOT Manga Inpainting (ONNX)',
    kind: 'inpainter',
    version: 'aot-gan-onnx',
    repoId: 'ogkalu/aot-inpainting',
    revision: '42ffc84ff1bd46dd95f1c5a41e83ee7e98f39189',
    fileName: 'aot.onnx',
    repoUrl: 'https://huggingface.co/ogkalu/aot-inpainting',
    downloadUrl:
      'https://huggingface.co/ogkalu/aot-inpainting/resolve/42ffc84ff1bd46dd95f1c5a41e83ee7e98f39189/aot.onnx',
    sizeBytes: 23_068_213,
    sha256: 'ffd39ed8e2a275869d3b49180d030f0d8b8b9c2c20ed0e099ecd207201f0eada',
    license: 'MIT',
    upstreamNotice:
      'ONNX export by ogkalu of AOT-GAN trained by zyddnys for manga-image-translator. Declared MIT license.',
    architecture: 'AOT-GAN (FP32, dynamic HxW)',
    inputSpec: 'image: float32[1,3,H,W] (-1..1), mask: float32[1,1,H,W] (0/1)',
    recommended: false,
    description:
      'Fast, compact (~22.0 MB) alternative inpainter (~3x faster on CPU than LaMa). Great for rapid iteration and lower-RAM systems.',
  },
];

export function findCatalogModelById(modelId: string): CleaningModelCatalogEntry | null {
  return CLEANING_MODEL_CATALOG.find((entry) => entry.id === modelId) ?? null;
}

export function listCatalogModelsByKind(
  kind: 'detector' | 'inpainter'
): CleaningModelCatalogEntry[] {
  return CLEANING_MODEL_CATALOG.filter((entry) => entry.kind === kind);
}
