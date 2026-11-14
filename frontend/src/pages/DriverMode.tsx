import { ConnectionStatus, type SessionViewProps } from "../components/ConnectionStatus";
import { MotionStatus, type MotionStatusProps } from "../components/MotionStatus";

export function DriverMode({ acknowledgment, sendSample, ...session }: SessionViewProps & MotionStatusProps) {
  return (
    <ConnectionStatus {...session} role="driver">
      {session.connection.phase === "connected" && (
        <MotionStatus acknowledgment={acknowledgment} sendSample={sendSample} />
      )}
    </ConnectionStatus>
  );
}
