import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@arynx/shared"],
  webpack(config) {
    // The wallet browser clients use browser storage and the standard console logger.
    config.resolve.alias = {
      ...config.resolve.alias,
      "@react-native-async-storage/async-storage": false,
      "pino-pretty": false,
    };
    return config;
  },
};

export default nextConfig;
