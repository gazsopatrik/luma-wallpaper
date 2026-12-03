from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def uid() -> str:
    return uuid4().hex


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Keyframe(StrictModel):
    time: float = Field(ge=0, le=3600)
    value: float = Field(ge=-10000, le=10000)


class Layer(StrictModel):
    id: str = Field(default_factory=uid, pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    name: str = Field(default="Layer", min_length=1, max_length=100)
    type: Literal["gradient", "aurora", "particles", "landscape", "text", "clock", "image", "video"]
    visible: bool = True
    locked: bool = False
    opacity: float = Field(default=1, ge=0, le=1)
    x: float = Field(default=50, ge=-200, le=300)
    y: float = Field(default=50, ge=-200, le=300)
    scale: float = Field(default=1, ge=0.01, le=10)
    rotation: float = Field(default=0, ge=-360, le=360)
    parallax: float = Field(default=0, ge=0, le=100)
    blur: float = Field(default=0, ge=0, le=50)
    blend: Literal["source-over", "screen", "multiply", "lighter", "overlay"] = "source-over"
    color: str = "#79f2cb"
    color2: str = "#162d54"
    speed: float = Field(default=1, ge=0, le=10)
    count: int = Field(default=90, ge=1, le=1000)
    size: float = Field(default=2, ge=0.1, le=200)
    text: str = Field(default="Stay curious.", max_length=1000)
    font_size: int = Field(default=64, ge=8, le=500)
    asset: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}\.[a-z0-9]{2,5}$")
    fit: Literal["cover", "contain", "stretch"] = "cover"
    keyframes: dict[Literal["x", "y", "opacity", "rotation", "scale"], list[Keyframe]] = Field(default_factory=dict)

    @field_validator("color", "color2")
    @classmethod
    def hex_color(cls, value):
        import re
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
            raise ValueError("Use a six-digit hex color, e.g. #79f2cb")
        return value

    @field_validator("keyframes")
    @classmethod
    def valid_frames(cls, tracks):
        bounds = {"x": (-200, 300), "y": (-200, 300), "opacity": (0, 1), "rotation": (-360, 360), "scale": (.01, 10)}
        for prop, frames in tracks.items():
            if len(frames) > 200:
                raise ValueError("At most 200 keyframes per property")
            times = [f.time for f in frames]
            if times != sorted(set(times)):
                raise ValueError("Keyframe times must be unique and increasing")
            low, high = bounds[prop]
            if any(not low <= f.value <= high for f in frames):
                raise ValueError(f"Keyframe {prop} values must be between {low} and {high}")
        return tracks


Number = Annotated[float, Field(ge=-1000, le=1000)]
Vector3 = tuple[Number, Number, Number]
Scale3 = tuple[Annotated[float, Field(ge=.001, le=100)], Annotated[float, Field(ge=.001, le=100)], Annotated[float, Field(ge=.001, le=100)]]
AssetID = Annotated[str, Field(pattern=r"^[a-f0-9]{64}\.[a-z0-9]{2,5}$")]


def validate_tracks(tracks, bounds):
    for prop, frames in tracks.items():
        if len(frames) > 200:
            raise ValueError("At most 200 keyframes per property")
        times = [frame.time for frame in frames]
        if times != sorted(set(times)):
            raise ValueError("Keyframe times must be unique and increasing")
        low, high = bounds[prop]
        if any(not low <= frame.value <= high for frame in frames):
            raise ValueError(f"Keyframe {prop} values must be between {low} and {high}")
    return tracks


class Camera3D(StrictModel):
    position: Vector3 = (7, 4, 9)
    target: Vector3 = (0, 1, 0)
    fov: float = Field(default=45, ge=10, le=120)
    parallax: float = Field(default=.25, ge=0, le=5)
    orbit_speed: float = Field(default=0, ge=-30, le=30, description="Automatic orbit in degrees per second")
    keyframes: dict[Literal["x", "y", "z", "target_x", "target_y", "target_z", "fov"], list[Keyframe]] = Field(default_factory=dict)

    @field_validator("keyframes")
    @classmethod
    def valid_frames(cls, value):
        return validate_tracks(value, {key: (10, 120) if key == "fov" else (-1000, 1000) for key in value})

    @model_validator(mode="after")
    def valid_camera(self):
        if sum((a-b)**2 for a, b in zip(self.position, self.target)) < .0001:
            raise ValueError("Camera position and target must be different")
        return self


class Object3D(StrictModel):
    id: str = Field(default_factory=uid, pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    name: str = Field(default="3D object", min_length=1, max_length=100)
    type: Literal["box", "sphere", "torus", "knot", "plane", "cylinder", "cone", "icosahedron", "model", "point_light", "directional_light", "spot_light"] = "box"
    visible: bool = True
    locked: bool = False
    position: Vector3 = (0, 1, 0)
    rotation: Vector3 = (0, 0, 0)
    scale: Scale3 = (1, 1, 1)
    color: str = "#78dcb9"
    metalness: float = Field(default=.25, ge=0, le=1)
    roughness: float = Field(default=.3, ge=0, le=1)
    emissive: str = "#000000"
    emissive_intensity: float = Field(default=0, ge=0, le=20)
    opacity: float = Field(default=1, ge=0, le=1)
    wireframe: bool = False
    cast_shadow: bool = True
    receive_shadow: bool = True
    asset: AssetID | None = None
    texture: AssetID | None = None
    override_material: bool = False
    normalize_model: bool = True
    animation_clip: int = Field(default=0, ge=-1, le=1000, description="GLB animation clip index, or -1 to disable")
    animation_speed: float = Field(default=1, ge=0, le=5)
    spin: Vector3 = (0, 0, 0)
    float_amplitude: float = Field(default=0, ge=0, le=20)
    float_period: float = Field(default=6, ge=.1, le=300)
    intensity: float = Field(default=20, ge=0, le=1000)
    distance: float = Field(default=50, ge=0, le=1000)
    angle: float = Field(default=40, ge=1, le=89)
    keyframes: dict[Literal["x", "y", "z", "rotation_x", "rotation_y", "rotation_z", "scale_x", "scale_y", "scale_z", "opacity"], list[Keyframe]] = Field(default_factory=dict)

    @field_validator("color", "emissive")
    @classmethod
    def valid_color(cls, value):
        return Layer.hex_color(value)

    @field_validator("keyframes")
    @classmethod
    def valid_frames(cls, value):
        return validate_tracks(value, {key: (0, 1) if key == "opacity" else (.001, 100) if key.startswith("scale_") else (-1000, 1000) for key in value})

    @model_validator(mode="after")
    def valid_assets(self):
        if self.asset and (self.type != "model" or not self.asset.endswith(".glb")):
            raise ValueError("3D model assets must be .glb files on model objects")
        if self.texture and self.texture.rsplit(".", 1)[-1] not in {"png", "jpg", "jpeg", "webp"}:
            raise ValueError("3D textures must be PNG, JPG, or WebP images")
        return self


class World3D(StrictModel):
    camera: Camera3D = Field(default_factory=Camera3D)
    objects: list[Object3D] = Field(default_factory=list, max_length=128)
    ambient_color: str = "#b9d4ff"
    ground_color: str = "#18202c"
    ambient_intensity: float = Field(default=1.5, ge=0, le=10)
    fog_color: str = "#080e1b"
    fog_density: float = Field(default=.025, ge=0, le=.3)
    exposure: float = Field(default=1, ge=.1, le=4)
    shadows: bool = True
    bloom: float = Field(default=.3, ge=0, le=2)

    @field_validator("ambient_color", "ground_color", "fog_color")
    @classmethod
    def valid_color(cls, value):
        return Layer.hex_color(value)

    @model_validator(mode="after")
    def unique_objects(self):
        if len({obj.id for obj in self.objects}) != len(self.objects):
            raise ValueError("3D object IDs must be unique")
        return self


class WallpaperControl(StrictModel):
    label: str = Field(min_length=1, max_length=60)
    type: Literal["slider", "choice", "color"]
    default: float | str
    min: float = 0
    max: float = 100
    options: list[Annotated[str, Field(min_length=1, max_length=60)]] = Field(default_factory=list, max_length=24)

    def accepts(self, value):
        if self.type == "slider":
            return type(value) in (float, int) and self.min <= value <= self.max
        if self.type == "choice":
            return value in self.options
        import re
        return isinstance(value, str) and re.fullmatch(r"#[a-fA-F0-9]{6}", value) is not None

    @model_validator(mode="after")
    def valid_default(self):
        if self.min >= self.max or not self.accepts(self.default):
            raise ValueError("Invalid control range or default")
        return self


class SceneScript(StrictModel):
    api_version: Literal[1] = 1
    source: str = Field(max_length=16384)
    controls: dict[Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{0,31}$")], WallpaperControl] = Field(default_factory=dict, max_length=16)

    def control_values(self, overrides):
        return {key: overrides[key] if key in overrides and spec.accepts(overrides[key]) else spec.default
                for key, spec in self.controls.items()}


class Scene(StrictModel):
    script: SceneScript | None = None
    schema_version: Literal[1, 2] = 1
    id: str = Field(default_factory=uid, pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    name: str = Field(default="Untitled scene", min_length=1, max_length=100)
    description: str = Field(default="", max_length=2000)
    width: int = Field(default=1920, ge=320, le=7680)
    height: int = Field(default=1080, ge=240, le=4320)
    duration: float = Field(default=20, ge=1, le=3600)
    background: str = "#080e1b"
    layers: list[Layer] = Field(default_factory=list, max_length=64)
    world: World3D | None = None
    revision: int = Field(default=0, ge=0)

    @field_validator("background")
    @classmethod
    def valid_color(cls, value):
        return Layer.hex_color(value)

    @model_validator(mode="after")
    def valid_layers(self):
        if len({layer.id for layer in self.layers}) != len(self.layers):
            raise ValueError("Layer IDs must be unique")
        if any(frame.time > self.duration for layer in self.layers for frames in layer.keyframes.values() for frame in frames):
            raise ValueError("Keyframes cannot extend beyond scene duration")
        if self.world:
            self.schema_version = 2
            tracks = [self.world.camera.keyframes, *(obj.keyframes for obj in self.world.objects)]
            if any(frame.time > self.duration for track in tracks for frames in track.values() for frame in frames):
                raise ValueError("3D keyframes cannot extend beyond scene duration")
        return self


SPAN_MONITOR = "__span__"
HexColor = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]


class AppPalette(StrictModel):
    background: HexColor = "#111516"
    surface: HexColor = "#181d1e"
    text: HexColor = "#edf3ef"
    accent: HexColor = "#b8f4d0"


class Settings(StrictModel):
    assignments: dict[str, str] = Field(default_factory=dict)
    paused: bool = False
    fps: Literal[15, 30, 60] = 30
    pause_fullscreen: bool = True
    pause_battery: bool = False
    mouse_parallax: bool = True
    desktop_clicks: bool = False
    wallpaper_controls: dict[str, dict[str, float | str]] = Field(default_factory=dict)
    playlist: list[str] = Field(default_factory=list, max_length=100)
    playlist_minutes: int = Field(default=15, ge=1, le=1440)
    palette_mode: Literal["wallpaper", "stock", "custom"] = "wallpaper"
    custom_palette: AppPalette = Field(default_factory=AppPalette)
    wallpaper_palettes: dict[str, AppPalette] = Field(default_factory=dict)

    @model_validator(mode="after")
    def exclusive_span(self):
        if SPAN_MONITOR in self.assignments and len(self.assignments) != 1:
            raise ValueError("Spanning and separate monitor assignments cannot be active together")
        return self
