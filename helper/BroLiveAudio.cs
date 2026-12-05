// BroLive Audio – egy kiválasztott program hangját veszi fel (mint az OBS "Alkalmazás hangrögzítés"),
// és WebSocketen átadja a BroLive oldalnak. Windows 10 21H2+ / Windows 11 kell hozzá.
// Fordítás: build.bat (a Windows beépített .NET Framework fordítójával, telepítés nélkül).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace BroLiveAudio
{
    // ---------------- WASAPI COM interfészek ----------------
    [ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioClient
    {
        [PreserveSig] int Initialize(int shareMode, uint streamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr audioSessionGuid);
        [PreserveSig] int GetBufferSize(out uint size);
        [PreserveSig] int GetStreamLatency(out long latency);
        [PreserveSig] int GetCurrentPadding(out uint padding);
        [PreserveSig] int IsFormatSupported(int shareMode, IntPtr pFormat, out IntPtr closest);
        [PreserveSig] int GetMixFormat(out IntPtr format);
        [PreserveSig] int GetDevicePeriod(out long def, out long min);
        [PreserveSig] int Start();
        [PreserveSig] int Stop();
        [PreserveSig] int Reset();
        [PreserveSig] int SetEventHandle(IntPtr handle);
        [PreserveSig] int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
    }

    [ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioCaptureClient
    {
        [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
        [PreserveSig] int ReleaseBuffer(uint frames);
        [PreserveSig] int GetNextPacketSize(out uint frames);
    }

    [ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceAsyncOperation
    {
        [PreserveSig] int GetActivateResult(out int activateResult, [MarshalAs(UnmanagedType.IUnknown)] out object activatedInterface);
    }

    [ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IActivateAudioInterfaceCompletionHandler
    {
        [PreserveSig] int ActivateCompleted(IActivateAudioInterfaceAsyncOperation operation);
    }

    [ComImport, Guid("94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAgileObject { }

    class CompletionHandler : IActivateAudioInterfaceCompletionHandler, IAgileObject
    {
        public readonly ManualResetEvent Done = new ManualResetEvent(false);
        public int Result;
        public object Interface;

        public int ActivateCompleted(IActivateAudioInterfaceAsyncOperation operation)
        {
            try
            {
                int hr;
                object iface;
                operation.GetActivateResult(out hr, out iface);
                Result = hr;
                Interface = iface;
            }
            catch (Exception e)
            {
                Result = Marshal.GetHRForException(e);
            }
            Done.Set();
            return 0;
        }
    }

    static class Native
    {
        [DllImport("Mmdevapi.dll", ExactSpelling = true, PreserveSig = false)]
        public static extern void ActivateAudioInterfaceAsync(
            [MarshalAs(UnmanagedType.LPWStr)] string deviceInterfacePath,
            [MarshalAs(UnmanagedType.LPStruct)] Guid riid,
            IntPtr activationParams,
            IActivateAudioInterfaceCompletionHandler completionHandler,
            out IActivateAudioInterfaceAsyncOperation activationOperation);
    }

    // ---------------- Egy program hangjának felvétele ----------------
    class ProcessCapture
    {
        const uint AUDCLNT_STREAMFLAGS_LOOPBACK = 0x00020000;
        const uint AUDCLNT_STREAMFLAGS_EVENTCALLBACK = 0x00040000;
        const uint AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM = 0x80000000;
        const uint AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY = 0x08000000;
        const uint AUDCLNT_BUFFERFLAGS_SILENT = 0x2;
        public const int SampleRate = 48000;
        public const int Channels = 2;
        const int BytesPerFrame = 4; // 16 bit sztereó

        readonly int pid;
        readonly Action<byte[]> onData;
        Thread thread;
        volatile bool running;
        public string Error;

        public ProcessCapture(int pid, Action<byte[]> onData)
        {
            this.pid = pid;
            this.onData = onData;
        }

        public bool Start()
        {
            var ready = new ManualResetEvent(false);
            thread = new Thread(() => Run(ready));
            thread.SetApartmentState(ApartmentState.MTA);
            thread.IsBackground = true;
            running = true;
            thread.Start();
            ready.WaitOne(5000);
            return Error == null;
        }

        public void Stop()
        {
            running = false;
            if (thread != null) thread.Join(1000);
        }

        void Run(ManualResetEvent ready)
        {
            IntPtr activationParams = IntPtr.Zero, propVariant = IntPtr.Zero, format = IntPtr.Zero;
            IAudioClient client = null;
            var evt = new AutoResetEvent(false);
            try
            {
                // AUDIOCLIENT_ACTIVATION_PARAMS { type = PROCESS_LOOPBACK, pid, mode = INCLUDE_TARGET_PROCESS_TREE }
                activationParams = Marshal.AllocHGlobal(12);
                Marshal.WriteInt32(activationParams, 0, 1);
                Marshal.WriteInt32(activationParams, 4, pid);
                Marshal.WriteInt32(activationParams, 8, 0);

                // PROPVARIANT (VT_BLOB)
                propVariant = Marshal.AllocHGlobal(24);
                for (int i = 0; i < 24; i++) Marshal.WriteByte(propVariant, i, 0);
                Marshal.WriteInt16(propVariant, 0, 65);
                Marshal.WriteInt32(propVariant, 8, 12);
                Marshal.WriteIntPtr(propVariant, 16, activationParams);

                var handler = new CompletionHandler();
                IActivateAudioInterfaceAsyncOperation op;
                Native.ActivateAudioInterfaceAsync("VAD\\Process_Loopback", typeof(IAudioClient).GUID, propVariant, handler, out op);
                if (!handler.Done.WaitOne(5000)) throw new Exception("Időtúllépés az aktiválásnál");
                if (handler.Result != 0) throw new Exception("Aktiválás sikertelen: 0x" + handler.Result.ToString("X8"));
                client = (IAudioClient)handler.Interface;

                // WAVEFORMATEX: 48 kHz, 16 bit, sztereó PCM
                format = Marshal.AllocHGlobal(18);
                Marshal.WriteInt16(format, 0, 1);
                Marshal.WriteInt16(format, 2, Channels);
                Marshal.WriteInt32(format, 4, SampleRate);
                Marshal.WriteInt32(format, 8, SampleRate * BytesPerFrame);
                Marshal.WriteInt16(format, 12, BytesPerFrame);
                Marshal.WriteInt16(format, 14, 16);
                Marshal.WriteInt16(format, 16, 0);

                int hr = client.Initialize(0,
                    AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                    200000, 0, format, IntPtr.Zero);
                if (hr != 0) throw new Exception("Initialize hiba: 0x" + hr.ToString("X8"));
                hr = client.SetEventHandle(evt.SafeWaitHandle.DangerousGetHandle());
                if (hr != 0) throw new Exception("SetEventHandle hiba: 0x" + hr.ToString("X8"));
                Guid captureIid = typeof(IAudioCaptureClient).GUID;
                object svc;
                hr = client.GetService(ref captureIid, out svc);
                if (hr != 0) throw new Exception("GetService hiba: 0x" + hr.ToString("X8"));
                var capture = (IAudioCaptureClient)svc;
                hr = client.Start();
                if (hr != 0) throw new Exception("Start hiba: 0x" + hr.ToString("X8"));
                ready.Set();

                while (running)
                {
                    evt.WaitOne(100);
                    uint packet;
                    while (running && capture.GetNextPacketSize(out packet) == 0 && packet > 0)
                    {
                        IntPtr data;
                        uint frames, flags;
                        ulong devPos, qpc;
                        if (capture.GetBuffer(out data, out frames, out flags, out devPos, out qpc) != 0) break;
                        var bytes = new byte[frames * BytesPerFrame];
                        if ((flags & AUDCLNT_BUFFERFLAGS_SILENT) == 0 && frames > 0) Marshal.Copy(data, bytes, 0, bytes.Length);
                        capture.ReleaseBuffer(frames);
                        if (bytes.Length > 0) onData(bytes);
                    }
                }
                client.Stop();
            }
            catch (Exception e)
            {
                Error = e.Message;
                ready.Set();
            }
            finally
            {
                if (client != null) Marshal.ReleaseComObject(client);
                if (format != IntPtr.Zero) Marshal.FreeHGlobal(format);
                if (propVariant != IntPtr.Zero) Marshal.FreeHGlobal(propVariant);
                if (activationParams != IntPtr.Zero) Marshal.FreeHGlobal(activationParams);
            }
        }
    }

    // ---------------- Minimális WebSocket szerver ----------------
    class Client
    {
        readonly TcpClient tcp;
        readonly NetworkStream stream;
        readonly object sendLock = new object();
        ProcessCapture capture;
        public bool Open = true;

        public Client(TcpClient tcp)
        {
            this.tcp = tcp;
            this.tcp.NoDelay = true;
            stream = tcp.GetStream();
        }

        public void Run()
        {
            try
            {
                if (!Handshake()) return;
                Program.Log("BroLive oldal csatlakozott.");
                while (Open)
                {
                    int opcode;
                    byte[] payload = ReadFrame(out opcode);
                    if (payload == null || opcode == 8) break;
                    if (opcode == 9) { Send(10, payload); continue; }
                    if (opcode == 1) HandleCommand(Encoding.UTF8.GetString(payload).Trim());
                }
            }
            catch (Exception) { }
            finally
            {
                StopCapture();
                Open = false;
                try { tcp.Close(); } catch { }
                Program.Log("BroLive oldal lecsatlakozott.");
            }
        }

        void HandleCommand(string cmd)
        {
            if (cmd == "list")
            {
                SendText(ListPrograms());
            }
            else if (cmd.StartsWith("capture:"))
            {
                StopCapture();
                int pid;
                if (!int.TryParse(cmd.Substring(8), out pid)) { SendText("{\"type\":\"error\",\"msg\":\"Rossz PID\"}"); return; }
                string name = "?";
                try { name = Process.GetProcessById(pid).ProcessName; } catch { }
                var c = new ProcessCapture(pid, data => { if (Open) Send(2, data); });
                if (c.Start())
                {
                    capture = c;
                    Program.Log("Hangfelvétel: " + name + " (PID " + pid + ")");
                    SendText("{\"type\":\"started\",\"pid\":" + pid + ",\"rate\":" + ProcessCapture.SampleRate + "}");
                }
                else
                {
                    Program.Log("Hiba: " + c.Error);
                    SendText("{\"type\":\"error\",\"msg\":\"" + Json(c.Error) + "\"}");
                }
            }
            else if (cmd == "stop")
            {
                StopCapture();
            }
        }

        void StopCapture()
        {
            if (capture != null) { capture.Stop(); capture = null; }
        }

        static string ListPrograms()
        {
            var sb = new StringBuilder("{\"type\":\"list\",\"programs\":[");
            var items = new List<KeyValuePair<string, string>>();
            int self = Process.GetCurrentProcess().Id;
            foreach (var p in Process.GetProcesses())
            {
                try
                {
                    if (p.Id == self || p.MainWindowHandle == IntPtr.Zero || string.IsNullOrEmpty(p.MainWindowTitle)) continue;
                    string entry = "{\"pid\":" + p.Id + ",\"name\":\"" + Json(p.ProcessName) + "\",\"title\":\"" + Json(p.MainWindowTitle) + "\"}";
                    items.Add(new KeyValuePair<string, string>(p.ProcessName.ToLowerInvariant(), entry));
                }
                catch { }
            }
            items.Sort((a, b) => string.Compare(a.Key, b.Key, StringComparison.Ordinal));
            for (int i = 0; i < items.Count; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append(items[i].Value);
            }
            sb.Append("]}");
            return sb.ToString();
        }

        static string Json(string s)
        {
            if (s == null) return "";
            var sb = new StringBuilder();
            foreach (char ch in s)
            {
                if (ch == '"') sb.Append("\\\"");
                else if (ch == '\\') sb.Append("\\\\");
                else if (ch < 0x20) sb.Append("\\u" + ((int)ch).ToString("x4"));
                else sb.Append(ch);
            }
            return sb.ToString();
        }

        bool Handshake()
        {
            var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var reader = new StringBuilder();
            var buf = new byte[1];
            while (!reader.ToString().EndsWith("\r\n\r\n"))
            {
                if (stream.Read(buf, 0, 1) <= 0 || reader.Length > 16384) return false;
                reader.Append((char)buf[0]);
            }
            foreach (var line in reader.ToString().Split(new[] { "\r\n" }, StringSplitOptions.RemoveEmptyEntries))
            {
                int i = line.IndexOf(':');
                if (i > 0) headers[line.Substring(0, i).Trim()] = line.Substring(i + 1).Trim();
            }
            string origin;
            headers.TryGetValue("Origin", out origin);
            if (!Program.OriginAllowed(origin))
            {
                Program.Log("Elutasítva, idegen oldal próbált csatlakozni: " + (origin ?? "(nincs)"));
                var deny = Encoding.ASCII.GetBytes("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
                stream.Write(deny, 0, deny.Length);
                return false;
            }
            string key;
            if (!headers.TryGetValue("Sec-WebSocket-Key", out key)) return false;
            string accept;
            using (var sha = SHA1.Create())
                accept = Convert.ToBase64String(sha.ComputeHash(Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
            var resp = Encoding.ASCII.GetBytes(
                "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
            stream.Write(resp, 0, resp.Length);
            return true;
        }

        byte[] ReadExact(int n)
        {
            var b = new byte[n];
            int off = 0;
            while (off < n)
            {
                int r = stream.Read(b, off, n - off);
                if (r <= 0) return null;
                off += r;
            }
            return b;
        }

        byte[] ReadFrame(out int opcode)
        {
            opcode = 0;
            var h = ReadExact(2);
            if (h == null) return null;
            opcode = h[0] & 0x0F;
            bool masked = (h[1] & 0x80) != 0;
            long len = h[1] & 0x7F;
            if (len == 126) { var e = ReadExact(2); if (e == null) return null; len = (e[0] << 8) | e[1]; }
            else if (len == 127) { var e = ReadExact(8); if (e == null) return null; len = 0; for (int i = 0; i < 8; i++) len = (len << 8) | e[i]; }
            if (len > 1 << 20) return null;
            byte[] mask = masked ? ReadExact(4) : null;
            var payload = ReadExact((int)len);
            if (payload == null) return null;
            if (mask != null) for (int i = 0; i < payload.Length; i++) payload[i] ^= mask[i % 4];
            return payload;
        }

        void SendText(string s) { Send(1, Encoding.UTF8.GetBytes(s)); }

        void Send(int opcode, byte[] data)
        {
            lock (sendLock)
            {
                if (!Open) return;
                try
                {
                    byte[] header;
                    if (data.Length < 126) header = new byte[] { (byte)(0x80 | opcode), (byte)data.Length };
                    else if (data.Length < 65536) header = new byte[] { (byte)(0x80 | opcode), 126, (byte)(data.Length >> 8), (byte)data.Length };
                    else
                    {
                        header = new byte[10];
                        header[0] = (byte)(0x80 | opcode);
                        header[1] = 127;
                        long l = data.Length;
                        for (int i = 9; i >= 2; i--) { header[i] = (byte)l; l >>= 8; }
                    }
                    stream.Write(header, 0, header.Length);
                    stream.Write(data, 0, data.Length);
                }
                catch { Open = false; }
            }
        }
    }

    static class Program
    {
        public const int Port = 47800;

        public static bool OriginAllowed(string origin)
        {
            if (string.IsNullOrEmpty(origin)) return false;
            origin = origin.ToLowerInvariant();
            return origin == "https://alexanderkristof.github.io"
                || origin.StartsWith("http://localhost:")
                || origin.StartsWith("http://127.0.0.1:");
        }

        public static void Log(string msg)
        {
            Console.WriteLine("[" + DateTime.Now.ToString("HH:mm:ss") + "] " + msg);
        }

        static void Main()
        {
            Console.Title = "BroLive Audio";
            Console.OutputEncoding = Encoding.UTF8;
            Console.WriteLine("BroLive Audio – program-hang felvétel a BroLive-hoz");
            Console.WriteLine("Hagyd nyitva ezt az ablakot, amíg streamelsz. Bezárás: Ctrl+C vagy az X.");
            Console.WriteLine();
            TcpListener listener;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, Port);
                listener.Start();
            }
            catch (Exception e)
            {
                Console.WriteLine("Nem tudom megnyitni a " + Port + " portot (már fut egy példány?): " + e.Message);
                Console.WriteLine("Nyomj Entert a kilépéshez.");
                Console.ReadLine();
                return;
            }
            Log("Fut, várja a BroLive oldalt (127.0.0.1:" + Port + ").");
            while (true)
            {
                var tcp = listener.AcceptTcpClient();
                var c = new Client(tcp);
                var t = new Thread(c.Run);
                t.IsBackground = true;
                t.Start();
            }
        }
    }
}
