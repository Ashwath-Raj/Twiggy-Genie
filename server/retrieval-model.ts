import { resolve } from 'node:path'
import {
  env,
  pipeline,
  CLIPVisionModelWithProjection,
  AutoProcessor,
  RawImage,
} from '@huggingface/transformers'
env.allowRemoteModels = false
const root = resolve(process.env.DISCOVERY_MODELS || 'var/discovery-model')
const config = {
  local_files_only: true,
  device: 'cpu' as const,
  dtype: 'q8' as const,
  session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
}
const loadEncoder = () => pipeline('feature-extraction', resolve(root, 'text'), config)
let encoder: ReturnType<typeof loadEncoder> | undefined
export async function encodeTexts(texts: string[]) {
  encoder ??= loadEncoder().catch((error) => {
    encoder = undefined
    throw error
  })
  const model = await encoder
  const output = await model(texts, { pooling: 'mean', normalize: true })
  return output.tolist() as number[][]
}

const loadVision = () =>
  Promise.all([
    CLIPVisionModelWithProjection.from_pretrained(resolve(root, 'vision'), config),
    AutoProcessor.from_pretrained(resolve(root, 'vision'), { local_files_only: true }),
  ])
let vision: ReturnType<typeof loadVision> | undefined
export async function encodePhoto(png: Buffer) {
  vision ??= loadVision().catch((error) => {
    vision = undefined
    throw error
  })
  const [model, processor] = await vision
  const image = await RawImage.fromBlob(new Blob([new Uint8Array(png)], { type: 'image/png' }))
  const { pixel_values } = await processor(image)
  const { image_embeds } = await model({ pixel_values })
  return (image_embeds.tolist() as number[][])[0]
}
