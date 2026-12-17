import AVFoundation
import MediaToolbox

/// Mesure le niveau du son réellement joué (crête depuis la dernière lecture).
/// Sert à repérer le silence de fin des fichiers YouTube dont AVPlayer surestime la durée :
/// le titre est fini depuis longtemps, mais le lecteur continue à « jouer » du vide.
final class LevelMeter {
    private let lock = NSLock()
    private var peak: Float = 0
    private var fresh = false
    fileprivate var isFloat = false

    fileprivate func add(_ v: Float) {
        lock.lock(); if v > peak { peak = v }; fresh = true; lock.unlock()
    }

    /// Crête depuis l'appel précédent, ou nil si aucun son n'est passé par la mesure.
    func takePeak() -> Float? {
        lock.lock(); defer { lock.unlock() }
        guard fresh else { return nil }
        let p = peak
        peak = 0; fresh = false
        return p
    }

    /// Branche la mesure sur la piste audio de l'élément (asynchrone, sans effet sur le son).
    static func attach(to item: AVPlayerItem) -> LevelMeter {
        let meter = LevelMeter()
        item.asset.loadTracks(withMediaType: .audio) { [weak item] tracks, _ in
            guard let track = tracks?.first, let tap = makeTap(meter) else { return }
            let params = AVMutableAudioMixInputParameters(track: track)
            params.audioTapProcessor = tap
            let mix = AVMutableAudioMix()
            mix.inputParameters = [params]
            DispatchQueue.main.async { item?.audioMix = mix }
        }
        return meter
    }

    private static func makeTap(_ meter: LevelMeter) -> MTAudioProcessingTap? {
        var callbacks = MTAudioProcessingTapCallbacks(
            version: kMTAudioProcessingTapCallbacksVersion_0,
            clientInfo: UnsafeMutableRawPointer(Unmanaged.passRetained(meter).toOpaque()),
            init: { _, clientInfo, storageOut in storageOut.pointee = clientInfo },
            finalize: { tap in
                Unmanaged<LevelMeter>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).release()
            },
            prepare: { tap, _, format in
                let m = Unmanaged<LevelMeter>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
                let f = format.pointee
                m.isFloat = f.mFormatID == kAudioFormatLinearPCM
                    && (f.mFormatFlags & kAudioFormatFlagIsFloat) != 0 && f.mBitsPerChannel == 32
            },
            unprepare: nil,
            process: { tap, frames, _, bufferList, framesOut, flagsOut in
                guard MTAudioProcessingTapGetSourceAudio(tap, frames, bufferList, flagsOut, nil, framesOut) == noErr else { return }
                let m = Unmanaged<LevelMeter>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
                guard m.isFloat else { return }
                var peak: Float = 0
                for buf in UnsafeMutableAudioBufferListPointer(bufferList) {
                    guard let data = buf.mData else { continue }
                    let n = Int(buf.mDataByteSize) / MemoryLayout<Float>.size
                    let p = data.assumingMemoryBound(to: Float.self)
                    for i in 0..<n { let v = abs(p[i]); if v > peak { peak = v } }
                }
                m.add(peak)
            })
        var tap: MTAudioProcessingTap?
        let err = MTAudioProcessingTapCreate(kCFAllocatorDefault, &callbacks, kMTAudioProcessingTapCreationFlag_PostEffects, &tap)
        if err != noErr {
            Unmanaged<LevelMeter>.fromOpaque(callbacks.clientInfo!).release()
            return nil
        }
        return tap
    }
}
