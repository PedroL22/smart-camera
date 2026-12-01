import type { SmartCameraApi } from "../../shared/types";

declare global {
  interface Window {
    smartCamera: SmartCameraApi;
  }
}
