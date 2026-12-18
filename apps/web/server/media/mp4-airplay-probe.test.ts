import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { inspectMp4AirPlayCompatibility } from "./mp4-airplay-probe";

const box = (type: string, payload: Buffer) => {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payload.length, 0);
  header.write(type, 4, 4, "ascii");
  return Buffer.concat([header, payload]);
};

const hdlr = (handler: string) => {
  const payload = Buffer.alloc(24);
  payload.write(handler, 8, 4, "ascii");
  return box("hdlr", payload);
};

const videoStsd = (fourcc: string) => {
  const entry = Buffer.alloc(24);
  entry.writeUInt32BE(24, 0);
  entry.write(fourcc, 4, 4, "ascii");
  const stsdHeader = Buffer.alloc(8);
  stsdHeader.writeUInt32BE(1, 4);
  return box("stsd", Buffer.concat([stsdHeader, entry]));
};

const audioStsd = (fourcc: string, channels: number) => {
  const entry = Buffer.alloc(28);
  entry.writeUInt32BE(28, 0);
  entry.write(fourcc, 4, 4, "ascii");
  entry.writeUInt16BE(0, 16);
  entry.writeUInt16BE(channels, 24);
  const stsdHeader = Buffer.alloc(8);
  stsdHeader.writeUInt32BE(1, 4);
  return box("stsd", Buffer.concat([stsdHeader, entry]));
};

const trak = (handler: string, stsdBox: Buffer) =>
  box(
    "trak",
    box(
      "mdia",
      Buffer.concat([hdlr(handler), box("minf", box("stbl", stsdBox))]),
    ),
  );

const ftyp = () => box("ftyp", Buffer.from("isom\0\0\0\0isom", "ascii"));
const mdat = () => box("mdat", Buffer.alloc(32));

describe("inspectMp4AirPlayCompatibility", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  const writeTempMp4 = async (name: string, content: Buffer) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "mp4-probe-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, name);
    await writeFile(filePath, content);
    return filePath;
  };

  it("accepts faststart H.264 + stereo AAC MP4 files", async () => {
    const moov = box(
      "moov",
      Buffer.concat([
        trak("vide", videoStsd("avc1")),
        trak("soun", audioStsd("mp4a", 2)),
      ]),
    );
    const filePath = await writeTempMp4(
      "good.mp4",
      Buffer.concat([ftyp(), moov, mdat()]),
    );
    await expect(inspectMp4AirPlayCompatibility(filePath)).resolves.toEqual({
      compatible: true,
    });
  });

  it("flags MP4 files whose moov atom is after mdat", async () => {
    const moov = box(
      "moov",
      Buffer.concat([
        trak("vide", videoStsd("avc1")),
        trak("soun", audioStsd("mp4a", 2)),
      ]),
    );
    const filePath = await writeTempMp4(
      "moov-end.mp4",
      Buffer.concat([ftyp(), mdat(), moov]),
    );
    await expect(inspectMp4AirPlayCompatibility(filePath)).resolves.toEqual({
      compatible: false,
      reason: "moov-after-mdat",
    });
  });

  it("flags video-only MP4 files with no audio track", async () => {
    const moov = box("moov", trak("vide", videoStsd("avc1")));
    const filePath = await writeTempMp4(
      "silent.mp4",
      Buffer.concat([ftyp(), moov, mdat()]),
    );
    await expect(inspectMp4AirPlayCompatibility(filePath)).resolves.toEqual({
      compatible: false,
      reason: "missing-audio",
    });
  });

  it("flags unsupported video codecs like hev1 and vp09", async () => {
    const hev1Moov = box(
      "moov",
      Buffer.concat([
        trak("vide", videoStsd("hev1")),
        trak("soun", audioStsd("mp4a", 2)),
      ]),
    );
    const filePath = await writeTempMp4(
      "hev1.mp4",
      Buffer.concat([ftyp(), hev1Moov, mdat()]),
    );
    await expect(inspectMp4AirPlayCompatibility(filePath)).resolves.toEqual({
      compatible: false,
      reason: "unsupported-video:hev1",
    });
  });

  it("flags unsupported audio codecs and multichannel audio", async () => {
    const ac3Path = await writeTempMp4(
      "ac3.mp4",
      Buffer.concat([
        ftyp(),
        box(
          "moov",
          Buffer.concat([
            trak("vide", videoStsd("avc1")),
            trak("soun", audioStsd("ac-3", 2)),
          ]),
        ),
        mdat(),
      ]),
    );
    await expect(inspectMp4AirPlayCompatibility(ac3Path)).resolves.toEqual({
      compatible: false,
      reason: "unsupported-audio:ac-3",
    });

    const sixChPath = await writeTempMp4(
      "6ch.mp4",
      Buffer.concat([
        ftyp(),
        box(
          "moov",
          Buffer.concat([
            trak("vide", videoStsd("avc1")),
            trak("soun", audioStsd("mp4a", 6)),
          ]),
        ),
        mdat(),
      ]),
    );
    await expect(inspectMp4AirPlayCompatibility(sixChPath)).resolves.toEqual({
      compatible: false,
      reason: "multichannel-audio",
    });
  });

  it("accepts audio-only M4A files", async () => {
    const moov = box("moov", trak("soun", audioStsd("mp4a", 2)));
    const filePath = await writeTempMp4(
      "audio.m4a",
      Buffer.concat([ftyp(), moov, mdat()]),
    );
    await expect(inspectMp4AirPlayCompatibility(filePath)).resolves.toEqual({
      compatible: true,
    });
  });
});
