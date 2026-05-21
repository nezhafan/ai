package backend

import (
	"bytes"
	"encoding/binary"
	"os"
)

// extractExifBytes reads a JPEG file and returns the raw bytes of the first
// APP1 EXIF marker, or nil if none is found.
func extractExifBytes(path string) ([]byte, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}

	limit := min(len(data)-9, len(data)-10)
	for i := range limit + 1 {
		if data[i] != 0xFF || data[i+1] != 0xE1 {
			continue
		}
		if string(data[i+4:i+10]) != "Exif\x00\x00" {
			continue
		}
		length := int(binary.BigEndian.Uint16(data[i+2 : i+4]))
		end := min(i+2+length, len(data))
		segment := make([]byte, end-i)
		copy(segment, data[i:end])
		return segment, nil
	}

	return nil, nil
}

const gpsTag = uint16(0x8825)
const entrySize = 12

// stripGpsExif returns a copy of rawExif with GPS tag zeroed out in IFD0.
func stripGpsExif(rawExif []byte) []byte {
	if len(rawExif) < 10+8 {
		return rawExif
	}

	tiffData := rawExif[10:]
	if len(tiffData) < 8 {
		return rawExif
	}

	var order binary.ByteOrder = binary.BigEndian
	if tiffData[0] == 0x49 && tiffData[1] == 0x49 {
		order = binary.LittleEndian
	}

	ifd0Offset := order.Uint32(tiffData[4:8])
	if int(ifd0Offset) >= len(tiffData)-2 {
		return rawExif
	}

	count := order.Uint16(tiffData[ifd0Offset : ifd0Offset+2])
	entryBase := int(ifd0Offset) + 2
	result := make([]byte, len(rawExif))
	copy(result, rawExif)

	for i := range count {
		pos := entryBase + int(i)*entrySize
		if pos+entrySize > len(tiffData) {
			break
		}
		tag := order.Uint16(tiffData[pos : pos+2])
		if tag == gpsTag {
			for j := range entrySize {
				result[10+pos+j] = 0
			}
			break
		}
	}

	return result
}

func writeJPEGFileWithExif(jpegBytes []byte, exifBytes []byte, outputPath string) error {
	if len(jpegBytes) < 2 || jpegBytes[0] != 0xFF || jpegBytes[1] != 0xD8 {
		return os.WriteFile(outputPath, jpegBytes, 0644)
	}

	if len(exifBytes) == 0 {
		return os.WriteFile(outputPath, jpegBytes, 0644)
	}

	var buf bytes.Buffer
	buf.Write(jpegBytes[:2]) // SOI
	buf.Write(exifBytes)
	buf.Write(jpegBytes[2:])

	return os.WriteFile(outputPath, buf.Bytes(), 0644)
}
