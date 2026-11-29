"""Validate portable, self-contained GLB 2.0 models before importing them."""
import json
import struct


def validate_glb(data: bytes) -> dict:
    if len(data) < 20:
        raise ValueError("GLB file is truncated")
    magic, version, total = struct.unpack_from("<4sII", data)
    if magic != b"glTF" or version != 2 or total != len(data):
        raise ValueError("Expected a complete binary glTF 2.0 (.glb) file")
    length, kind = struct.unpack_from("<II", data, 12)
    if kind != 0x4E4F534A or length > 8 * 1024 * 1024 or 20 + length > total or length % 4:
        raise ValueError("Invalid GLB JSON chunk")
    def invalid_constant(value):
        raise ValueError("Non-finite number in GLB JSON")
    try:
        document = json.loads(data[20:20+length], parse_constant=invalid_constant)
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError("Invalid GLB JSON") from exc
    if not isinstance(document, dict) or not isinstance(document.get("asset"), dict) or document["asset"].get("version") != "2.0":
        raise ValueError("Model must use glTF 2.0")
    for key in ("buffers", "nodes", "images", "accessors", "animations", "extensionsUsed"):
        if not isinstance(document.get(key, []), list):
            raise ValueError(f"Invalid GLB JSON: {key} must be a list")
    for key in ("buffers", "accessors", "animations"):
        if not all(isinstance(item, dict) for item in document.get(key, [])):
            raise ValueError(f"Invalid GLB JSON: {key} entries must be objects")
    offset, binary_length = 20 + length, 0
    while offset < total:
        if offset + 8 > total:
            raise ValueError("Truncated GLB chunk")
        size, chunk_type = struct.unpack_from("<II", data, offset)
        offset += 8
        if size % 4 or offset + size > total:
            raise ValueError("Invalid GLB chunk length")
        if chunk_type == 0x004E4942:
            if binary_length:
                raise ValueError("GLB has multiple binary chunks")
            binary_length = size
        offset += size
    def inspect(value):
        if isinstance(value, dict):
            for key, child in value.items():
                if key == "uri" and (not isinstance(child, str) or not child.startswith(("data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,", "data:application/octet-stream;base64,", "data:application/gltf-buffer;base64,"))):
                    raise ValueError("GLB must embed all textures and buffers; external URLs and file paths are not supported")
                inspect(child)
        elif isinstance(value, list):
            for child in value:
                inspect(child)
    inspect(document)
    unsupported = {"KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_meshopt_compression", "KHR_texture_basisu"}
    if unsupported.intersection(document.get("extensionsUsed", [])):
        raise ValueError("Export an uncompressed GLB with embedded PNG/JPG/WebP textures (Draco, Meshopt, and KTX2 decoders are not bundled)")
    for buffer in document.get("buffers", []):
        if not buffer.get("uri") and not 0 <= buffer.get("byteLength", -1) <= binary_length:
            raise ValueError("GLB buffer exceeds its binary chunk")
    if len(document.get("nodes", [])) > 10000 or len(document.get("images", [])) > 128:
        raise ValueError("Model exceeds 10,000 nodes or 128 textures")
    if sum(accessor.get("count", 0) for accessor in document.get("accessors", [])) > 8_000_000:
        raise ValueError("Model geometry exceeds the 8 million accessor-element budget")
    return {"animations": [clip.get("name", f"Animation {index + 1}") for index, clip in enumerate(document.get("animations", []))], "nodes": len(document.get("nodes", []))}
