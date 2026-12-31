/** What the relay host says when it has nothing to send a packet with. */
export const NO_SENDER = 4;

/**
 * The script a relay host runs to send the packet. It arrives on stdin and
 * holds only base64, an IPv4 address and a number.
 */
export function relayScript(
  packet: Buffer,
  address: string,
  port: number,
): string {
  return `data='${packet.toString("base64")}'; addr='${address}'; port=${port}
if command -v python3 >/dev/null 2>&1; then
python3 - "$data" "$addr" "$port" <<'PY'
import base64, socket, sys
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
s.sendto(base64.b64decode(sys.argv[1]), (sys.argv[2], int(sys.argv[3])))
PY
elif command -v perl >/dev/null 2>&1; then
perl -MSocket -MMIME::Base64 -e 'socket(my $s, PF_INET, SOCK_DGRAM, 0) or die; setsockopt($s, SOL_SOCKET, SO_BROADCAST, 1) or die; send($s, decode_base64($ARGV[0]), 0, sockaddr_in($ARGV[2], inet_aton($ARGV[1]))) or die' "$data" "$addr" "$port"
else
exit ${NO_SENDER}
fi
`;
}
