using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace Vault.Client;

/// <summary>The server's HTTP API for Vault. See docs/vault.md and docs/design.md, "API".</summary>
public sealed class VaultApi : IDisposable
{
    /// <summary>The code of the VaultApiException for a download bigger than it may be.</summary>
    internal const string TooBig = "too_big";

    private readonly HttpClient _http;

    public VaultApi(Uri server, string? token = null, HttpMessageHandler? handler = null)
    {
        Server = WithTrailingSlash(server);
        _http = handler is null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
        _http.BaseAddress = Server;
        _http.Timeout = TimeSpan.FromHours(1); // big files on slow connections
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("vault-client/" + typeof(VaultApi).Assembly.GetName().Version);
        if (token != null)
        {
            _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }
    }

    public Uri Server { get; }

    public void Dispose() => _http.Dispose();

    public Task<Account> MeAsync(CancellationToken ct = default) => GetAsync<Account>("api/me", ct);

    public Task<SyncResult> SyncAsync(long since, CancellationToken ct = default) =>
        GetAsync<SyncResult>("api/sync?since=" + since.ToString(CultureInfo.InvariantCulture), ct);

    public Task<FolderListing> ListAsync(string path, bool deleted = false, CancellationToken ct = default) =>
        GetAsync<FolderListing>("api/folders?path=" + Uri.EscapeDataString(path) + (deleted ? "&deleted=true" : ""), ct);

    public Task<FileDetail> FileAsync(long fileId, CancellationToken ct = default) =>
        GetAsync<FileDetail>("api/files/" + fileId.ToString(CultureInfo.InvariantCulture), ct);

    public async Task<List<VaultFile>> CheckoutsAsync(bool mine = false, CancellationToken ct = default) =>
        (await GetAsync<FileList>(mine ? "api/checkouts?mine=true" : "api/checkouts", ct).ConfigureAwait(false)).Files;

    public async Task DownloadAsync(long fileId, int version, Stream destination, CancellationToken ct = default)
    {
        var uri = string.Format(CultureInfo.InvariantCulture, "api/files/{0}/content?version={1}", fileId, version);
        using var response = await _http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
        await EnsureSuccessAsync(response).ConfigureAwait(false);
        using var body = await response.Content.ReadAsStreamAsync().ConfigureAwait(false);
        await body.CopyToAsync(destination, 81920, ct).ConfigureAwait(false);
    }

    /// <summary>What the server offers for download, like the add-in's installer.</summary>
    public Task<List<Download>> DownloadsAsync(CancellationToken ct = default) => GetAsync<List<Download>>("api/downloads", ct);

    /// <summary>One of the downloads, by name.</summary>
    public async Task DownloadSoftwareAsync(string name, Stream destination, CancellationToken ct = default)
    {
        using var response = await _http.GetAsync("api/downloads/" + Uri.EscapeDataString(name), HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
        await EnsureSuccessAsync(response).ConfigureAwait(false);
        using var body = await response.Content.ReadAsStreamAsync().ConfigureAwait(false);
        await body.CopyToAsync(destination, 81920, ct).ConfigureAwait(false);
    }

    /// <summary>
    /// One of the downloads, by name, whole, if it's at most maxBytes (a signature, say): anything bigger is a
    /// VaultApiException (TooBig), read no further.
    /// </summary>
    internal async Task<byte[]> DownloadSoftwareAsync(string name, int maxBytes, CancellationToken ct = default)
    {
        using var response = await _http.GetAsync("api/downloads/" + Uri.EscapeDataString(name), HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
        await EnsureSuccessAsync(response).ConfigureAwait(false);
        using var body = await response.Content.ReadAsStreamAsync().ConfigureAwait(false);
        var data = new byte[maxBytes + 1];
        var length = 0;
        int read;
        while (length < data.Length && (read = await body.ReadAsync(data, length, data.Length - length, ct).ConfigureAwait(false)) > 0)
        {
            length += read;
        }
        if (length > maxBytes)
        {
            throw new VaultApiException((int)response.StatusCode, TooBig, $"{name} on the server is bigger than {maxBytes} bytes");
        }
        Array.Resize(ref data, length);
        return data;
    }

    /// <summary>Whether the server already has these contents, so the upload can be skipped.</summary>
    public async Task<bool> HasBlobAsync(string sha256, CancellationToken ct = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Head, "api/blobs/" + sha256);
        using var response = await _http.SendAsync(request, ct).ConfigureAwait(false);
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return false;
        }
        await EnsureSuccessAsync(response).ConfigureAwait(false);
        return true;
    }

    /// <summary>Upload file contents. The server checks them against the SHA-256.</summary>
    public async Task UploadBlobAsync(string sha256, Stream content, CancellationToken ct = default)
    {
        using var body = new StreamContent(content, 81920);
        body.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        using var response = await _http.PutAsync("api/blobs/" + sha256, body, ct).ConfigureAwait(false);
        await EnsureSuccessAsync(response).ConfigureAwait(false);
    }

    /// <summary>
    /// Lock files for this computer: all of them, or none (a "checked_out" error says who has them).
    /// With force, take over check-outs elsewhere: your own, or anyone's if you're a lead there.
    /// </summary>
    public async Task<List<VaultFile>> CheckoutAsync(IEnumerable<string> paths, string host, bool force = false, CancellationToken ct = default) =>
        (await PostAsync<FileList>("api/checkout", new { files = paths.ToList(), host, force }, ct).ConfigureAwait(false)).Files;

    /// <summary>Recent events you can see, newest first; with fileId, only that file's.</summary>
    public Task<List<VaultEvent>> ActivityAsync(long? fileId = null, int limit = 100, CancellationToken ct = default) =>
        GetAsync<List<VaultEvent>>(
            "api/activity?limit=" + limit.ToString(CultureInfo.InvariantCulture)
            + (fileId is { } id ? "&file_id=" + id.ToString(CultureInfo.InvariantCulture) : ""),
            ct);

    public async Task<List<VaultFile>> UndoCheckoutAsync(IEnumerable<string> paths, CancellationToken ct = default) =>
        (await PostAsync<FileList>("api/undo-checkout", new { files = paths.ToList() }, ct).ConfigureAwait(false)).Files;

    public Task<CheckinResult> CheckinAsync(CheckinRequest request, CancellationToken ct = default) =>
        PostAsync<CheckinResult>("api/checkin", request, ct);

    public async Task<List<VaultFile>> DeleteAsync(IEnumerable<string> paths, bool force = false, CancellationToken ct = default) =>
        (await PostAsync<FileList>("api/delete", new { files = paths.ToList(), force }, ct).ConfigureAwait(false)).Files;

    /// <summary>Move files and folders (vault paths) into a folder, made if it isn't there.</summary>
    public Task<Moved> MoveAsync(IEnumerable<string> files, IEnumerable<string> folders, string to, CancellationToken ct = default) =>
        PostAsync<Moved>("api/move", new { files = files.ToList(), folders = folders.ToList(), to }, ct);

    /// <summary>
    /// Rename a file (keeping its type) or a folder, by vault path: give one of them. Refused (code in_use) where files
    /// that use it, or what's in the folder, wouldn't find it afterwards; force goes ahead all the same. A server from
    /// before force says no to those, as it did.
    /// </summary>
    public Task<Moved> RenameAsync(string? file, string? folder, string name, bool force = false, CancellationToken ct = default) =>
        PostAsync<Moved>("api/rename", new { file, folder, name, force }, ct);

    /// <summary>Say what files are called, or whether they're vendors' parts: no new version, and no check-out needed.</summary>
    public async Task<List<VaultFile>> DescribeAsync(IEnumerable<FileDescription> files, CancellationToken ct = default) =>
        (await PostAsync<FileList>("api/files/metadata", new { files = files.ToList() }, ct).ConfigureAwait(false)).Files;

    /// <summary>Whether new files take part numbers, and the next one; null from servers from before part numbers.</summary>
    public async Task<NumberingInfo?> NumberingAsync(CancellationToken ct = default)
    {
        try
        {
            return await GetAsync<NumberingInfo>("api/numbering", ct).ConfigureAwait(false);
        }
        catch (VaultApiException e) when (e.StatusCode == 404)
        {
            return null;
        }
    }

    /// <summary>The kinds of part numbers (their last three digits), retired ones too.</summary>
    public Task<List<PartKind>> PartKindsAsync(CancellationToken ct = default) => GetAsync<List<PartKind>>("api/part-kinds", ct);

    /// <summary>Hand out the next part numbers, of a kind: a file checked in named by one takes it, and its title.</summary>
    public async Task<List<IssuedNumber>> ReserveNumbersAsync(string kind, string title = "", int count = 1, CancellationToken ct = default) =>
        (await PostAsync<IssuedNumberList>("api/numbers", new { kind, title, count }, ct).ConfigureAwait(false)).Numbers;

    /// <summary>Your part numbers that no file has yet, oldest first.</summary>
    public async Task<List<IssuedNumber>> MyNumbersAsync(CancellationToken ct = default) =>
        (await GetAsync<IssuedNumberList>("api/numbers", ct).ConfigureAwait(false)).Numbers;

    /// <summary>Give back part numbers you got and didn't use: no file ever takes them.</summary>
    public async Task<List<IssuedNumber>> ReleaseNumbersAsync(IEnumerable<string> numbers, CancellationToken ct = default) =>
        (await PostAsync<IssuedNumberList>("api/numbers/release", new { numbers = numbers.ToList() }, ct).ConfigureAwait(false)).Numbers;

    /// <summary>Pause the vault (admins): every change but yours, from host, waits until it's unpaused.</summary>
    public Task<PauseInfo> PauseAsync(string host, string reason, CancellationToken ct = default) =>
        SendAsync<PauseInfo>(HttpMethod.Put, "api/vault/pause", new { host, reason }, ct);

    /// <summary>Unpause the vault (admins).</summary>
    public async Task UnpauseAsync(CancellationToken ct = default)
    {
        using var response = await _http.DeleteAsync("api/vault/pause", ct).ConfigureAwait(false);
        await EnsureSuccessAsync(response).ConfigureAwait(false);
    }

    /// <summary>A file's 3D models for Caliper: each version's, newest first, in each configuration.</summary>
    public async Task<List<CaliperModelInfo>> CaliperModelsAsync(long fileId, CancellationToken ct = default) =>
        (await GetAsync<CaliperModelList>("api/files/" + fileId.ToString(CultureInfo.InvariantCulture) + "/caliper", ct).ConfigureAwait(false)).Models;

    /// <summary>Which of these versions, in these configurations, have no 3D model yet (of files you can see).</summary>
    internal async Task<List<CaliperModelKey>> MissingCaliperModelsAsync(List<CaliperModelKey> models, CancellationToken ct = default) =>
        (await PostAsync<CaliperMissing>("api/caliper/missing", new { models }, ct).ConfigureAwait(false)).Missing;

    /// <summary>Save a version's 3D model: a part's mesh (uploaded first) or an assembly's components.</summary>
    internal Task<CaliperModelInfo> PutCaliperModelAsync(long fileId, CaliperModelRequest request, CancellationToken ct = default) =>
        SendAsync<CaliperModelInfo>(HttpMethod.Put, "api/files/" + fileId.ToString(CultureInfo.InvariantCulture) + "/caliper", request, ct);

    /// <summary>Which of these drawings' versions have no PDF yet (of files you can see).</summary>
    internal async Task<List<DrawingKey>> MissingDrawingPdfsAsync(List<DrawingKey> drawings, CancellationToken ct = default) =>
        (await PostAsync<DrawingsMissing>("api/drawings/missing", new { drawings }, ct).ConfigureAwait(false)).Missing;

    /// <summary>Save a drawing version's PDF, of all its sheets (uploaded first).</summary>
    internal Task<DrawingPdfInfo> PutDrawingPdfAsync(long fileId, DrawingPdfRequest request, CancellationToken ct = default) =>
        SendAsync<DrawingPdfInfo>(HttpMethod.Put, "api/files/" + fileId.ToString(CultureInfo.InvariantCulture) + "/drawing/pdf", request, ct);

    /// <summary>The last step of browser sign-in (see BrowserSignIn).</summary>
    public Task<IssuedToken> RedeemSignInCodeAsync(string code, string verifier, CancellationToken ct = default) =>
        PostAsync<IssuedToken>("auth/client/token", new { code, verifier }, ct);

    /// <summary>Development servers only (YJSP_DEV_AUTH): a token for any email, without Google.</summary>
    public Task<IssuedToken> DevTokenAsync(string email, string name = "", CancellationToken ct = default) =>
        PostAsync<IssuedToken>("auth/dev-token", new { email, name }, ct);

    internal static Uri WithTrailingSlash(Uri server) =>
        server.AbsoluteUri.EndsWith("/", StringComparison.Ordinal) ? server : new Uri(server.AbsoluteUri + "/");

    private async Task<T> GetAsync<T>(string uri, CancellationToken ct)
    {
        using var response = await _http.GetAsync(uri, ct).ConfigureAwait(false);
        return await ReadAsync<T>(response).ConfigureAwait(false);
    }

    private Task<T> PostAsync<T>(string uri, object body, CancellationToken ct) => SendAsync<T>(HttpMethod.Post, uri, body, ct);

    private async Task<T> SendAsync<T>(HttpMethod method, string uri, object body, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(method, uri)
        {
            Content = new StringContent(JsonSerializer.Serialize(body, Json.Options), Encoding.UTF8, "application/json"),
        };
        using var response = await _http.SendAsync(request, ct).ConfigureAwait(false);
        return await ReadAsync<T>(response).ConfigureAwait(false);
    }

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        await EnsureSuccessAsync(response).ConfigureAwait(false);
        var text = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
        return JsonSerializer.Deserialize<T>(text, Json.Options)
            ?? throw new VaultApiException((int)response.StatusCode, "bad_response", "The server sent an empty response");
    }

    private static async Task EnsureSuccessAsync(HttpResponseMessage response)
    {
        if (response.IsSuccessStatusCode)
        {
            return;
        }
        var text = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
        throw ParseError((int)response.StatusCode, response.ReasonPhrase, text);
    }

    internal static VaultApiException ParseError(int status, string? reason, string body)
    {
        try
        {
            using var document = JsonDocument.Parse(body);
            var root = document.RootElement;
            if (root.ValueKind == JsonValueKind.Object)
            {
                if (root.TryGetProperty("error", out var code) && code.ValueKind == JsonValueKind.String)
                {
                    var message = root.TryGetProperty("message", out var m) && m.ValueKind == JsonValueKind.String ? m.GetString() : null;
                    JsonElement? details = root.TryGetProperty("details", out var d) ? d.Clone() : null;
                    return new VaultApiException(status, code.GetString() ?? "error", message ?? reason ?? "Request failed", details);
                }
                if (root.TryGetProperty("detail", out var detail))
                {
                    return new VaultApiException(status, "invalid_request", "The server rejected the request: " + detail.GetRawText());
                }
            }
        }
        catch (JsonException)
        {
            // Not JSON (a proxy's error page, say); fall through to the generic message.
        }
        var snippet = body.Length > 200 ? body.Substring(0, 200) : body;
        var text = string.Format(CultureInfo.InvariantCulture, "{0} {1} {2}", status, reason, snippet).Trim();
        return new VaultApiException(status, "http_error", text);
    }
}
