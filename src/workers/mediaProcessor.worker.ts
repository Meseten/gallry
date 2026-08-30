export interface ProcessedMediaMeta {
  id: string;
  dHash: string;
  colors: string[];
  isDuplicate: boolean;
  isBurst: boolean;
}

const COLOR_MAP = [
  { name: 'red', r: 255, g: 0, b: 0 },
  { name: 'green', r: 0, g: 255, b: 0 },
  { name: 'blue', r: 0, g: 0, b: 255 },
  { name: 'yellow', r: 255, g: 255, b: 0 },
  { name: 'cyan', r: 0, g: 255, b: 255 },
  { name: 'purple', r: 128, g: 0, b: 128 },
  { name: 'orange', r: 255, g: 165, b: 0 },
  { name: 'pink', r: 255, g: 192, b: 203 },
  { name: 'black', r: 0, g: 0, b: 0 },
  { name: 'white', r: 255, g: 255, b: 255 },
  { name: 'gray', r: 128, g: 128, b: 128 },
];

function getClosestColor(r: number, g: number, b: number) {
  let minDistance = Infinity;
  let closest = 'dark';
  for (const color of COLOR_MAP) {
    const dist = Math.sqrt((r - color.r) ** 2 + (g - color.g) ** 2 + (b - color.b) ** 2);
    if (dist < minDistance) {
      minDistance = dist;
      closest = color.name;
    }
  }
  return closest;
}

function hammingDistance(hash1: string, hash2: string) {
  let distance = 0;
  for (let i = 0; i < 64; i++) {
    if (hash1[i] !== hash2[i]) distance++;
  }
  return distance;
}

self.onmessage = async (e: MessageEvent) => {
  const { type, payload } = e.data;
  
  if (type === 'PROCESS_BATCH') {
    const { items } = payload;
    const results: ProcessedMediaMeta[] = [];
    const canvas = new OffscreenCanvas(9, 8);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    
    if (!ctx) return;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type === 'video') continue;

      try {
        let blob: Blob;
        if (item.file) {
          blob = item.file;
        } else if (item.fallbackUrl) {
          const res = await fetch(item.fallbackUrl);
          blob = await res.blob();
        } else {
          continue;
        }

        const bitmap = await createImageBitmap(blob, { resizeWidth: 64, resizeHeight: 64 });
        
        // 1. Color Quantization
        ctx.clearRect(0, 0, 9, 8);
        ctx.drawImage(bitmap, 0, 0, 1, 1);
        const colorData = ctx.getImageData(0, 0, 1, 1).data;
        const dominantColor = getClosestColor(colorData[0], colorData[1], colorData[2]);
        
        // 2. dHash (Difference Hash)
        ctx.drawImage(bitmap, 0, 0, 9, 8);
        const imgData = ctx.getImageData(0, 0, 9, 8).data;
        
        let dHash = '';
        for (let row = 0; row < 8; row++) {
          for (let col = 0; col < 8; col++) {
            const leftPixelIdx = (row * 9 + col) * 4;
            const rightPixelIdx = (row * 9 + (col + 1)) * 4;
            
            const leftLuma = (imgData[leftPixelIdx] + imgData[leftPixelIdx+1] + imgData[leftPixelIdx+2]) / 3;
            const rightLuma = (imgData[rightPixelIdx] + imgData[rightPixelIdx+1] + imgData[rightPixelIdx+2]) / 3;
            
            dHash += leftLuma > rightLuma ? '1' : '0';
          }
        }
        
        // 3. Duplicate & Burst Detection
        let isDuplicate = false;
        let isBurst = false;
        
        if (i > 0) {
          const prev = results[i - 1];
          if (prev) {
            const timeDiff = Math.abs(item.lastModified - items[i-1].lastModified);
            if (timeDiff < 2000) isBurst = true;
            if (hammingDistance(dHash, prev.dHash) < 10) isDuplicate = true;
          }
        }

        results.push({ id: item.id, dHash, colors: [dominantColor], isDuplicate, isBurst });
        bitmap.close();
      } catch (err) {
        console.error("Worker processing failed for item:", item.id, err);
      }
    }
    
    self.postMessage({ type: 'BATCH_COMPLETED', payload: results });
  }
};