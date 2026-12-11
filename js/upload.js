/**
 * 대용량 파일 업로드 모듈
 * - 6단계에서 Drive API v3 Resumable Upload (8MB 청크 + 이어 올리기 + uploadChunkRelay 폴백)과 연동됩니다.
 */
import { CONFIG } from '../config.js';

/**
 * 이미지 리사이징 (고화질 2048px / 프로필 512px)
 */
export async function resizeImageFile(file, maxDim = CONFIG.UPLOAD.HIGH_QUALITY_MAX_DIM) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width <= maxDim && height <= maxDim) {
        resolve(file);
        return;
      }
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) return reject(new Error('이미지 변환 실패'));
          resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
        },
        'image/jpeg',
        0.88
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('이미지를 읽을 수 없습니다'));
    };
    img.src = url;
  });
}
