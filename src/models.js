// The open-source models ClipWorks can use, and what each tool needs from the computer. Shared by the app (window.BF) and by the
// main process for the installer's model list (require). Each model downloads once into the app's models folder: at install time if
// the user ticks it, or later when its tool first needs it.
'use strict';
const BF = {
  /* key: what the app calls it; name and tools: what the installer shows; need: the system check rule it follows; label: how the
     download prompt names it; files: [local file, source, SHA-256]. The hash is pinned because the sources are public repositories
     whose files can change (and the speech engine is a program): main.js keeps a download only when it matches. Updating a model
     means updating its hash here and in BaseWorks' src\Hub\Models.cs. */
  MODELS: [
    { key: 'whisper', name: 'Speech recognition', tools: 'Transcription, subtitles from audio, text-based editing', need: 'transcribe', mb: 574, licence: 'MIT',
      label: 'the Whisper large-v3 turbo speech model (MIT)', files: [['ggml-large-v3-turbo-q5_0.bin', 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin', '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2']] },
    { key: 'yunet', name: 'Face detector', tools: 'Smart Reframe, Face Refinement, facial recognition', need: 'faces', mb: 0.2, licence: 'MIT',
      label: 'the YuNet face detector (OpenCV Zoo, MIT)', files: [['face_detection_yunet_2023mar.onnx', 'https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx', '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4']] },
    { key: 'sface', name: 'Face recognition', tools: 'Facial recognition', need: 'people', mb: 39, licence: 'Apache-2.0',
      label: 'the SFace face recognition model (OpenCV Zoo, Apache-2.0)', files: [['face_recognition_sface_2021dec.onnx', 'https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx', '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79']] },
    { key: 'sam', name: 'Object masks', tools: 'Magic Mask', need: 'mask', mb: 78, licence: 'Apache-2.0',
      label: 'SAM 2.1 tiny (Meta, Apache-2.0)', files: [['vision_encoder_fp16.onnx', '7773e79d589dada8e1e630cc7eb18b17b2c5b4faeb1eaab5ebf9df618ecbd50a'], ['vision_encoder_fp16.onnx_data', 'a4dd3759e9b6a476d991fb3493787992e78777e51462695e1bede71ae258103e'],
        ['prompt_encoder_mask_decoder_fp16.onnx', '00ac7200451f246e8307aa1a1648113f47dc45625738406403a0e6b86c69fc55'], ['prompt_encoder_mask_decoder_fp16.onnx_data', '027b457a53f5bd76bb401c59555448451d04b4eab6d2f6a6758406b40133ee2c']].map(([f, sha]) => ['sam21t_' + f, 'https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX/resolve/main/onnx/' + f, sha]) },
    { key: 'depth', name: 'Depth', tools: 'Depth Map', need: 'depth', mb: 50, licence: 'Apache-2.0',
      label: 'Depth Anything V2 Small (Apache-2.0)', files: [['depth_anything_v2_small_fp16.onnx', 'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_fp16.onnx', '2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04']] },
    { key: 'demucs', name: 'Music separation', tools: 'Music Remixer', need: 'remix', mb: 166, licence: 'MIT',
      label: 'the HT-Demucs music separation model (Meta, MIT; ONNX export by adowu)', files: [['htdemucs_fp16weights.onnx', 'https://huggingface.co/adowu/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx', 'd05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a']] },
    { key: 'esrgan', name: 'Upscaler', tools: 'Super Scale', need: 'scale', mb: 5, licence: 'BSD-3-Clause',
      label: 'the Real-ESRGAN x4 upscaler (BSD-3-Clause; ONNX export by TheGuy444)', files: [['realesrgan_x4.onnx', 'https://huggingface.co/TheGuy444/Real-ESRGAN-ONNX/resolve/main/onnx/model.onnx', '2d1810f8b75c6a899487decf933697241eafbe6327d7b723674ba6df73a08fda'], ['realesrgan_x4.data', 'https://huggingface.co/TheGuy444/Real-ESRGAN-ONNX/resolve/main/onnx/model.data', '512d0ec9940c2e9d85d27f2952f12a0b77b7841dc22df4ce9f3ea458bc98f37f']] },
    { key: 'clip', name: 'Picture search', tools: 'Object search', need: 'search', mb: 305, licence: 'MIT',
      label: 'the CLIP picture and text model (OpenAI, MIT; ONNX export by Xenova)', files: [['clip_b32_vision_fp16.onnx', 'onnx/vision_model_fp16.onnx', '35c4e0fb0aeee527dcde1693520b214a34424a786babd530f35366bad5844efd'], ['clip_b32_text_fp16.onnx', 'onnx/text_model_fp16.onnx', 'df587ffbf248bf20d44fa6e16adc5ebc27ead691860e5333dbdaab5fd6bf3f6e'],
        ['clip_b32_tokenizer.json', 'tokenizer.json', 'f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd']].map(([f, p, sha]) => [f, 'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/' + p, sha]) },
    { key: 'tts', name: 'Speech engine and voice', tools: 'Text to speech', need: 'tts', mb: 101, licence: 'MIT and GPL-3.0; voice CC BY 4.0', note: 'The voice is not cleared for commercial use.',
      label: 'the Piper speech engine (a small program, MIT; it includes espeak-ng, GPL-3.0) and a LibriTTS-R voice (CC BY 4.0)', files: [['piper_windows_amd64.zip', 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip', 'f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea'],
        ...[['en_US-libritts_r-medium.onnx', '10bb85e071d616fcf4071f369f1799d0491492ab3c5d552ec19fb548fac13195'], ['en_US-libritts_r-medium.onnx.json', 'b471dc60d2d8335e819c393d196d6fbf792817f40051257b269878505bc9afb3']].map(([f, sha]) => [f, 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/libritts_r/medium/' + f, sha])] },
    /* Chatterbox-Turbo speaks in the voice of a short reference clip. The language model and token embeddings are 4-bit (q4f16) and the
       speech encoder fp16; the decoder is fp32, because the fp16 one comes out garbled on WebGPU (checked by transcribing its speech). */
    { key: 'chatterbox', name: 'Voice from a clip', tools: 'Text to speech with Chatterbox', need: 'clone', mb: 1445, licence: 'MIT',
      label: 'Chatterbox-Turbo (Resemble AI, MIT)', files: [['onnx/language_model_q4f16.onnx', '4c5d83674c52bb71683a1ea1f60e2608b80cda48aafce67e8f8c03162c474ad5'], ['onnx/language_model_q4f16.onnx_data', 'f084f21f977e365e76e622d2958c309ff894537f7b7133ac7fc5ce8fc055d6f9'],
        ['onnx/embed_tokens_q4f16.onnx', 'e5c9507c89e770e35d68bdd669e4ae44b34272232e84f010f2c97959feae79b3'], ['onnx/embed_tokens_q4f16.onnx_data', '37e96447b5f3ef46f46fb35cc599cfcb95b277e5528cc0c89bab78169da620ef'],
        ['onnx/speech_encoder_fp16.onnx', '5544f87c3e1615a31f5dc3ccdf9ba52a9f5fb8f6018e72796235fc1cfd5ebc9f'], ['onnx/speech_encoder_fp16.onnx_data', 'd24b817ff61489373ab13033cbdc28a5ba8347341248a00f9a63f10888e81d73'],
        ['onnx/conditional_decoder.onnx', '8c43f3a1d0ddb1a86e226a244d7cda5396c67f5c6412789c23900c646e3ffc50'], ['onnx/conditional_decoder.onnx_data', '05f162a519f3e9abaf0b7337ae037f4af8b2b30c4455d39b2c61ed3a9b2b5476'],
        ['tokenizer.json', '3f04e34bea22f9144d1a19151154095bc9ce0430bf421304f5797e716288a906']].map(([p, sha]) => ['cbt_' + p.replace('onnx/', ''), 'https://huggingface.co/ResembleAI/chatterbox-turbo-ONNX/resolve/main/' + p, sha]) }
  ],
  /* What each tool needs. The models on the graphics card need WebGPU from a real graphics card (on software graphics or the processor
     alone they would take hours) and about 8 GB of memory; the face detector, face recognition, speech recognition and the speech engine
     also run on the processor and need about 4 GB. */
  NEEDS: { transcribe: { name: 'Transcription', gpu: false, ram: 4 }, faces: { name: 'Smart Reframe and Face Refinement', plural: true, gpu: false, ram: 4 }, people: { name: 'Facial recognition', gpu: false, ram: 4 }, search: { name: 'Object search', gpu: true, ram: 8 }, tts: { name: 'Text to speech', gpu: false, ram: 4 },
    mask: { name: 'Magic Mask', gpu: true, ram: 8 }, depth: { name: 'Depth Map', gpu: true, ram: 8 }, remix: { name: 'Music Remixer', gpu: true, ram: 8 }, scale: { name: 'Super Scale', gpu: true, ram: 8 },
    clone: { name: 'Text to speech with Chatterbox', gpu: true, ram: 8 } },
  /* Why a need can't be met on this hardware ({ gpu: 'ok' | 'software' | 'none', ramGB }), in a sentence; '' when it can. Memory counts as
     enough at three quarters of the figure (Windows reports less than is fitted when a graphics chip borrows some). */
  why(n, hw) {
    if (!n || !hw) return ''; const s = n.plural ? '' : 's';
    if (n.gpu && hw.gpu === 'none') return `${n.name} run${s} a neural model on the graphics card, and this computer's graphics card (or its driver) doesn't support WebGPU, which that needs.`;
    if (n.gpu && hw.gpu === 'software') return `${n.name} run${s} a neural model on the graphics card, and this computer only has software graphics.`;
    if (hw.ramGB < n.ram * 0.75) return `${n.name} need${s} about ${n.ram} GB of memory, and this computer has ${hw.ramGB} GB.`;
    return '';
  }
};
if (typeof module !== 'undefined' && module.exports) module.exports = BF; else window.BF = BF;
