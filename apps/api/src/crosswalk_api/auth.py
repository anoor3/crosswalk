from pydantic import BaseModel, ConfigDict, Field


class AuthPolicy(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    enabled: bool = False
    header_name: str = Field(default="Authorization", min_length=1)
    credentials: tuple[tuple[str, str], ...] = ()

    def tenant_for(self, header: str | None) -> str | None:
        if not self.enabled:
            return None
        if not header or not header.startswith("Bearer "):
            return None
        token = header.removeprefix("Bearer ").strip()
        return next((tenant for key, tenant in self.credentials if key == token), None)

    def accepts(self, header: str | None) -> bool:
        return not self.enabled or self.tenant_for(header) is not None
