export async function POST() {
  const apiKey = process.env.DEEPGRAM_API_KEY;
  if (!apiKey)
    return Response.json(
      { error: "DEEPGRAM_API_KEY not set" },
      { status: 500 },
    );

  const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
    method: "POST",
    headers: { Authorization: `Token ${apiKey}` },
  });

  if (!res.ok) {
    const text = await res.text();
    return Response.json(
      { error: `deepgram token request failed: ${text}` },
      { status: 502 },
    );
  }

  const { access_token: token } = await res.json();
  return Response.json({ token });
}
