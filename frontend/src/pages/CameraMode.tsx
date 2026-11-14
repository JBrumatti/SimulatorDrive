import { ConnectionStatus, type SessionViewProps } from "../components/ConnectionStatus";

export function CameraMode(props: SessionViewProps) {
  return <ConnectionStatus {...props} role="camera" />;
}
