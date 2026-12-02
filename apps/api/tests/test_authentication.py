from fastapi.testclient import TestClient

from crosswalk_api import ApiSettings, AuthPolicy, create_app


def test_required_authentication_rejects_missing_credentials() -> None:
    app = create_app(settings=ApiSettings(auth=AuthPolicy(enabled=True, credentials=(("secret", "acme"),))))
    assert TestClient(app).get("/health").status_code == 401


def test_required_authentication_rejects_unknown_credentials() -> None:
    app = create_app(settings=ApiSettings(auth=AuthPolicy(enabled=True, credentials=(("secret", "acme"),))))
    response = TestClient(app).get("/health", headers={"Authorization": "Bearer wrong"})
    assert response.status_code == 401


def test_authenticated_tenant_cannot_read_another_tenant() -> None:
    app = create_app(settings=ApiSettings(auth=AuthPolicy(enabled=True, credentials=(("secret", "acme"),))))
    client = TestClient(app)
    headers = {"Authorization": "Bearer secret"}
    assert client.get("/reviews", params={"tenant_id": "other"}, headers=headers).status_code == 403
    assert client.get("/reviews", params={"tenant_id": "acme"}, headers=headers).status_code == 200


def test_auth_policy_resolves_bearer_tenant() -> None:
    policy = AuthPolicy(enabled=True, credentials=(("secret", "acme"),))
    assert policy.tenant_for("Bearer secret") == "acme"
    assert policy.tenant_for("Basic secret") is None
