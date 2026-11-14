import { ConnectionStatus, type SessionViewProps } from "../components/ConnectionStatus";
import { MotionStatus, type MotionStatusProps } from "../components/MotionStatus";
import { VideoPanel } from "../components/VideoPanel";

export function DriverMode({ acknowledgment, sendSample, stream, videoFailed, ...session }:
  SessionViewProps & MotionStatusProps & { stream: MediaStream | null; videoFailed: boolean }) {
  return (
    <ConnectionStatus {...session} role="driver">
      {session.connection.phase === "connected" && (
        <>
          <VideoPanel stream={stream} cameraStreaming={session.connection.status.cameraStreaming}
            videoFailed={videoFailed} />
          <MotionStatus acknowledgment={acknowledgment} sendSample={sendSample} />
        </>
      )}
    </ConnectionStatus>
  );
}
