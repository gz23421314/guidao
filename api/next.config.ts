import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // 容器内的 multipart 请求先经过框架校验，明确允许本机前端端口以支持附件上传。
  ...(process.env.ORBIT_LOCAL_DOCKER === "1" ? {
    experimental: {
      serverActions: { allowedOrigins: ["127.0.0.1:4173", "localhost:4173"] },
    },
  } : {}),
};

export default nextConfig;
