import { open } from "node:fs/promises";

export type Mp4AirPlayCheck =
  | { compatible: true }
  | { compatible: false; reason: string };

type BoxHeader = {
  type: string;
  offset: number;
  size: number;
  headerSize: number;
};

const MAX_TOP_LEVEL_BOXES = 128;
const MAX_MOOV_BYTES = 16 * 1024 * 1024;
const APPLE_VIDEO_FOURCCS = new Set(["avc1", "avc3", "hvc1"]);

const readBoxHeaderAt = async (
  handle: Awaited<ReturnType<typeof open>>,
  offset: number,
  fileSize: number,
): Promise<BoxHeader | null> => {
  if (offset + 8 > fileSize) return null;
  const header = Buffer.alloc(16);
  const { bytesRead } = await handle.read(
    header,
    0,
    Math.min(16, fileSize - offset),
    offset,
  );
  if (bytesRead < 8) return null;

  let size = header.readUInt32BE(0);
  const type = header.toString("ascii", 4, 8);
  let headerSize = 8;

  if (size === 1) {
    if (bytesRead < 16) return null;
    size = Number(header.readBigUInt64BE(8));
    headerSize = 16;
  } else if (size === 0) {
    size = fileSize - offset;
  }

  if (!Number.isFinite(size) || size < headerSize || offset + size > fileSize) {
    return null;
  }

  return { type, offset, size, headerSize };
};

const iterChildBoxes = (
  buf: Buffer,
  start: number,
  end: number,
): Array<{ type: string; bodyStart: number; end: number }> => {
  const boxes: Array<{ type: string; bodyStart: number; end: number }> = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) break;
      size = Number(buf.readBigUInt64BE(pos + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (!Number.isFinite(size) || size < headerSize || pos + size > end) {
      break;
    }
    boxes.push({ type, bodyStart: pos + headerSize, end: pos + size });
    pos += size;
  }
  return boxes;
};

const findChild = (
  buf: Buffer,
  start: number,
  end: number,
  type: string,
) => iterChildBoxes(buf, start, end).find((box) => box.type === type) ?? null;

const inspectTrack = (
  buf: Buffer,
  trakStart: number,
  trakEnd: number,
): { kind: "vide" | "soun" | "other"; failure?: string } => {
  const mdia = findChild(buf, trakStart, trakEnd, "mdia");
  if (!mdia) return { kind: "other" };

  const hdlr = findChild(buf, mdia.bodyStart, mdia.end, "hdlr");
  if (!hdlr || hdlr.bodyStart + 12 > hdlr.end) return { kind: "other" };
  const handler = buf.toString("ascii", hdlr.bodyStart + 8, hdlr.bodyStart + 12);
  if (handler !== "vide" && handler !== "soun") return { kind: "other" };

  const minf = findChild(buf, mdia.bodyStart, mdia.end, "minf");
  const stbl = minf ? findChild(buf, minf.bodyStart, minf.end, "stbl") : null;
  const stsd = stbl ? findChild(buf, stbl.bodyStart, stbl.end, "stsd") : null;
  if (!stsd || stsd.bodyStart + 16 > stsd.end) return { kind: handler };

  const entryCount = buf.readUInt32BE(stsd.bodyStart + 4);
  if (entryCount < 1) return { kind: handler };

  const entryStart = stsd.bodyStart + 8;
  const fourcc = buf.toString("ascii", entryStart + 4, entryStart + 8);

  if (handler === "vide") {
    if (fourcc && !APPLE_VIDEO_FOURCCS.has(fourcc)) {
      return { kind: "vide", failure: `unsupported-video:${fourcc}` };
    }
    return { kind: "vide" };
  }

  if (fourcc && fourcc !== "mp4a") {
    return { kind: "soun", failure: `unsupported-audio:${fourcc}` };
  }

  if (entryStart + 26 <= stsd.end) {
    const version = buf.readUInt16BE(entryStart + 16);
    if ((version === 0 || version === 1) && entryStart + 26 <= stsd.end) {
      const channels = buf.readUInt16BE(entryStart + 24);
      if (channels > 2) return { kind: "soun", failure: "multichannel-audio" };
    } else if (version === 2 && entryStart + 52 <= stsd.end) {
      const channels = buf.readUInt32BE(entryStart + 48);
      if (channels > 2) return { kind: "soun", failure: "multichannel-audio" };
    }
  }

  return { kind: "soun" };
};

/**
 * Checks whether an MP4/MOV file is structured and encoded cleanly for direct
 * iOS Safari -> Apple TV AirPlay handoff (faststart moov before mdat, H.264/hvc1
 * video, and a stereo AAC audio track so iOS AVAudioSession promotes handoff).
 */
export const inspectMp4AirPlayCompatibility = async (
  filePath: string,
): Promise<Mp4AirPlayCheck> => {
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(filePath, "r");
    const { size: fileSize } = await handle.stat();

    let offset = 0;
    let count = 0;
    let hasFtyp = false;
    let moov: BoxHeader | null = null;
    let mdatOffset: number | null = null;

    while (offset < fileSize && count < MAX_TOP_LEVEL_BOXES) {
      const box = await readBoxHeaderAt(handle, offset, fileSize);
      if (!box) break;
      count += 1;
      if (box.type === "ftyp") hasFtyp = true;
      else if (box.type === "moov" && !moov) moov = box;
      else if (box.type === "mdat" && mdatOffset === null) mdatOffset = box.offset;
      offset += box.size;
    }

    if (!hasFtyp) return { compatible: true };
    if (!moov) return { compatible: false, reason: "missing-moov" };
    if (mdatOffset !== null && moov.offset > mdatOffset) {
      return { compatible: false, reason: "moov-after-mdat" };
    }

    const payloadSize = moov.size - moov.headerSize;
    if (payloadSize <= 0 || moov.size > MAX_MOOV_BYTES) {
      return { compatible: true };
    }

    const moovBuf = Buffer.alloc(payloadSize);
    const { bytesRead } = await handle.read(
      moovBuf,
      0,
      payloadSize,
      moov.offset + moov.headerSize,
    );
    if (bytesRead < payloadSize) return { compatible: true };

    let hasVideo = false;
    let hasAudio = false;
    for (const box of iterChildBoxes(moovBuf, 0, payloadSize)) {
      if (box.type !== "trak") continue;
      const track = inspectTrack(moovBuf, box.bodyStart, box.end);
      if (track.failure) {
        return { compatible: false, reason: track.failure };
      }
      if (track.kind === "vide") hasVideo = true;
      else if (track.kind === "soun") hasAudio = true;
    }

    if (hasVideo && !hasAudio) {
      return { compatible: false, reason: "missing-audio" };
    }
    return { compatible: true };
  } catch {
    return { compatible: true };
  } finally {
    await handle?.close().catch(() => {});
  }
};
