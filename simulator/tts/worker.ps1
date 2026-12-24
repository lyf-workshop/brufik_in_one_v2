# Windows PowerShell 5.1, UTF-8 NDJSON over redirected pipes.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = [Text.UTF8Encoding]::new($false)
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), $utf8)
$writer = [IO.StreamWriter]::new([Console]::OpenStandardOutput(), $utf8)
$writer.AutoFlush = $true

function ConvertTo-MandarinWave([string]$text) {
    $wave = [IO.MemoryStream]::new()
    $header = [IO.BinaryWriter]::new($wave)
    try {
        # SetOutputToWaveStream forces 22050 Hz. Reserve a PCM header and
        # ask SAPI to produce the simulator's 16 kHz samples directly.
        $wave.Position = 44
        $synth.SetOutputToAudioStream($wave, $format)
        try { $synth.Speak($text) }
        finally { $synth.SetOutputToNull() }
        $size = [int]($wave.Length - 44)
        if ($size -le 0) { throw 'No audio generated.' }

        $wave.Position = 0
        $header.Write([char[]]'RIFF')
        $header.Write([int](36 + $size))
        $header.Write([char[]]'WAVEfmt ')
        $header.Write([int]16)
        $header.Write([int16]1) # PCM
        $header.Write([int16]$format.ChannelCount)
        $header.Write([int]$format.SamplesPerSecond)
        $header.Write([int]$format.AverageBytesPerSecond)
        $header.Write([int16]$format.BlockAlign)
        $header.Write([int16]$format.BitsPerSample)
        $header.Write([char[]]'data')
        $header.Write($size)
        return [Convert]::ToBase64String($wave.GetBuffer(), 0, $wave.Length)
    } finally {
        $header.Dispose()
        $wave.Dispose()
    }
}

try {
    Add-Type -AssemblyName System.Speech
    $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    $voice = $synth.GetInstalledVoices() |
        Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'zh-CN' } |
        Select-Object -First 1
    if (-not $voice) { throw 'Install a Windows zh-CN desktop speech voice.' }
    $synth.SelectVoice($voice.VoiceInfo.Name)
    $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(
        16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
        [System.Speech.AudioFormat.AudioChannel]::Mono)
    $writer.WriteLine('{"type":"ready"}')
    while ($null -ne ($line = $reader.ReadLine())) {
        $id = $null
        try {
            $request = ConvertFrom-Json -InputObject $line
            $id = $request.id
            if ($null -eq $id) { throw 'Missing request id.' }
            if ($request.text -isnot [string] -or [string]::IsNullOrWhiteSpace($request.text)) {
                throw 'Expected non-empty text.'
            }
            $audio = ConvertTo-MandarinWave $request.text
            $writer.WriteLine((ConvertTo-Json -Compress -InputObject @{id = $id; audio = $audio}))
        } catch {
            $writer.WriteLine((ConvertTo-Json -Compress -InputObject @{id = $id; error = $_.Exception.Message}))
        } finally {
            $audio = $null
        }
    }
} finally {
    if ($synth) { $synth.Dispose() }
    $reader.Dispose()
    $writer.Dispose()
}
